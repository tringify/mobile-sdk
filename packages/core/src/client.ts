import { SESSION_REQUIRED, TringifyShopError } from "./errors.js";
import { parseDeepLink, type DeepLink, type DeepLinkOptions } from "./landing.js";
import { MemoryStorage, type SessionStorage } from "./storage.js";
import type {
  CartCheckoutInput,
  CartItemInput,
  CartResponse,
  CheckoutSessionInput,
  CheckoutSessionResponse,
  ConsentInput,
  EventInput,
  EventsResponse,
  SessionInput,
  SessionResponse,
  SignInCodeInput,
  SignInInput,
  SignInLink,
  SignInResponse,
  StoredSession,
  SurfaceLaunch,
  SurfaceLaunchInput,
  WishlistItemInput,
  WishlistRemoveInput,
} from "./types.js";

export const API_VERSION = "2026-11";
export const MAX_EVENTS_PER_REQUEST = 20;

type Fetch = (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{
  status: number;
  text(): Promise<string>;
}>;

export interface ClientOptions {
  /** The store's domain, such as `shop.example.com`. */
  storeDomain: string;
  /** The storefront key (`tfpk_…`) of the headless storefront the app belongs to. */
  shopKey: string;
  /** Where the session token is kept. Defaults to memory. */
  storage?: SessionStorage;
  /** Defaults to the global `fetch`. */
  fetch?: Fetch;
  /** Sent as `?language=` on every call when set. */
  language?: string;
  /**
   * The shopper's country (two-letter code), sent as `?country=` on every
   * call. The country a session was created with is used when this is not
   * set; catalog reads need one or the other.
   */
  country?: string;
  /**
   * Merged into every `createSession` call: country, consent, and for a
   * mobile app `surface: "mobile_app"` with `app`.
   */
  sessionDefaults?: SessionInput;
  /** The storage key; defaults to one per store domain. */
  storageKey?: string;
  /** Called whenever the stored session changes (new, rotated or cleared). */
  onSessionChange?: (session: StoredSession | null) => void;
}

/** What a store link names (`getRoute`). */
export interface StoreRoute {
  /** `home`, `shop`, `product`, `collection`, `category`, `brand`, `vendor`, the `*_list` pages, `page`, `policy`, `blog_list`, `blog`, `blog_category`, `metaobject`, `metaobject_list`, `search`, `cart`, `account`, `wishlist`, `track_order` or `redirect`. */
  type: string;
  handle?: string;
  /** Custom content type, for `metaobject` and `metaobject_list`. */
  content_type?: string;
  params?: Record<string, string>;
  redirect?: { path: string; status: number };
}

/**
 * A store link as its path and query: query values that repeat (several
 * filter values) come back as arrays, ready for `request`'s `query`.
 */
export function parseStoreLink(url: string): { path: string; query: Record<string, string | string[]> } {
  let rest = url.replace(/^https?:\/\/[^/]+/i, "");
  const hash = rest.indexOf("#");
  if (hash >= 0) rest = rest.slice(0, hash);
  const [path, search = ""] = rest.split("?");
  const query: Record<string, string | string[]> = {};
  for (const part of search.split("&")) {
    if (!part) continue;
    const [k = "", v = ""] = part.split("=");
    const key = decodeURIComponent(k.replace(/\+/g, " "));
    const value = decodeURIComponent(v.replace(/\+/g, " "));
    const prev = query[key];
    query[key] = prev === undefined ? value : Array.isArray(prev) ? [...prev, value] : [prev, value];
  }
  return { path: path || "/", query };
}

export interface RequestOptions {
  /** Query parameters; an array sends the name once per value (filters). */
  query?: Record<string, string | number | boolean | string[] | undefined | null>;
  body?: unknown;
  /** Send the shopper session header (default true when a session exists). */
  session?: boolean;
  idempotencyKey?: string;
}

export type LinkSessionPolicy = "always" | "if-attributed" | "if-no-session" | "never";

export interface HandleLinkOptions extends Partial<DeepLinkOptions> {
  /**
   * When to start a new session for the link. A new session starts a new
   * guest cart (a signed-in customer's cart follows the customer), so the
   * default starts one only when there is none; otherwise the link is sent
   * with the next session.
   */
  startSession?: LinkSessionPolicy;
  /** Where the shopper came from, when the platform reports it. */
  referrer?: string;
  /** Extra session fields for a session started here. */
  session?: SessionInput;
}

export interface HandledLink {
  link: DeepLink;
  /** The session started for the link, if one was. */
  session?: SessionResponse;
}

function normalizeDomain(domain: string): string {
  return domain.trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "").toLowerCase();
}

function mergeSession(defaults: SessionInput | undefined, input: SessionInput | undefined): SessionInput {
  const out: SessionInput = { ...(defaults ?? {}), ...(input ?? {}) };
  if (defaults?.app || input?.app) out.app = { ...(defaults?.app ?? {}), ...(input?.app ?? {}) } as SessionInput["app"];
  return out;
}

/** A Shopper API client for one store and one shopper. */
export class TringifyShopClient {
  readonly storeDomain: string;
  readonly baseURL: string;
  private readonly shopKey: string;
  private readonly storage: SessionStorage;
  private readonly fetchImpl: Fetch;
  private readonly storageKey: string;
  private readonly onSessionChange?: (session: StoredSession | null) => void;
  private language?: string;
  private country?: string;
  private sessionDefaults?: SessionInput;
  private current?: StoredSession | null;
  private loading?: Promise<StoredSession | null>;
  private pendingLanding?: { landing_url: string; referrer?: string };

  constructor(options: ClientOptions) {
    if (!options.storeDomain) throw new Error("storeDomain is required");
    if (!options.shopKey) throw new Error("shopKey is required");
    this.storeDomain = normalizeDomain(options.storeDomain);
    this.baseURL = `https://${this.storeDomain}/api/shop/${API_VERSION}`;
    this.shopKey = options.shopKey;
    this.storage = options.storage ?? new MemoryStorage();
    const globalFetch = (globalThis as { fetch?: Fetch }).fetch;
    const fetchImpl = options.fetch ?? (globalFetch ? globalFetch.bind(globalThis) : undefined);
    if (!fetchImpl) throw new Error("No fetch implementation: pass options.fetch");
    this.fetchImpl = fetchImpl;
    this.language = options.language;
    this.country = options.country;
    this.sessionDefaults = options.sessionDefaults;
    this.storageKey = options.storageKey ?? `tringify.shop.session:${this.storeDomain}`;
    this.onSessionChange = options.onSessionChange;
  }

  setLanguage(language: string | undefined): void {
    this.language = language;
  }

  /** Changes the country sent on every call (undefined: the session's). */
  setCountry(country: string | undefined): void {
    this.country = country;
  }

  setSessionDefaults(defaults: SessionInput): void {
    this.sessionDefaults = defaults;
  }

  // ---- Transport ------------------------------------------------------------

  async request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
    const params: string[] = [];
    const query = { ...(options.query ?? {}) };
    if (this.language && query.language === undefined) query.language = this.language;
    if (query.country === undefined) {
      const country = this.country ?? (await this.getStoredSession())?.country;
      if (country) query.country = country;
    }
    for (const [key, value] of Object.entries(query)) {
      for (const one of Array.isArray(value) ? value : [value]) {
        if (one === undefined || one === null || one === "") continue;
        params.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(one))}`);
      }
    }
    const url = `${this.baseURL}${path}${params.length ? `?${params.join("&")}` : ""}`;
    const headers: Record<string, string> = { Accept: "application/json", "Tringify-Shop-Key": this.shopKey };
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;
    if (options.session !== false) {
      const session = await this.getStoredSession();
      if (session) headers["Tringify-Shop-Session"] = session.token;
    }
    let response: { status: number; text(): Promise<string> };
    try {
      response = await this.fetchImpl(url, {
        method,
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
      });
    } catch (error) {
      throw new TringifyShopError(0, "NETWORK_ERROR", error instanceof Error ? error.message : "The request failed.");
    }
    const text = await response.text();
    let data: unknown = undefined;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    if (response.status >= 400) {
      const error = TringifyShopError.fromResponse(response.status, data);
      if (error.code === SESSION_REQUIRED && options.session !== false) await this.clearSession();
      throw error;
    }
    return data as T;
  }

  // ---- Session --------------------------------------------------------------

  /** The stored session, read from storage once. */
  async getStoredSession(): Promise<StoredSession | null> {
    if (this.current !== undefined) return this.current;
    this.loading ??= (async () => {
      try {
        const raw = await this.storage.getItem(this.storageKey);
        const parsed = raw ? (JSON.parse(raw) as StoredSession) : null;
        const live = parsed && parsed.token && (!parsed.expires_at || Date.parse(parsed.expires_at) > Date.now()) ? parsed : null;
        if (this.current === undefined) this.current = live;
      } catch {
        if (this.current === undefined) this.current = null;
      }
      return this.current ?? null;
    })();
    return this.loading;
  }

  async hasSession(): Promise<boolean> {
    return (await this.getStoredSession()) !== null;
  }

  private async storeSession(session: StoredSession | null): Promise<void> {
    this.current = session;
    if (session) await this.storage.setItem(this.storageKey, JSON.stringify(session));
    else await this.storage.removeItem(this.storageKey);
    this.onSessionChange?.(session);
  }

  /** Forgets the session (the next call that needs one must start a new session). */
  async clearSession(): Promise<void> {
    await this.storeSession(null);
  }

  /** Keeps a landing URL to send with the next `createSession`. */
  setPendingLanding(landingURL: string, referrer?: string): void {
    this.pendingLanding = { landing_url: landingURL, referrer };
  }

  /**
   * `POST /sessions`: starts a shopper session and keeps its token. The
   * client's session defaults and any pending landing URL are merged in.
   */
  async createSession(input: SessionInput = {}): Promise<SessionResponse> {
    const body = mergeSession(this.sessionDefaults, input);
    if (!body.landing_url && this.pendingLanding) {
      body.landing_url = this.pendingLanding.landing_url;
      if (!body.referrer && this.pendingLanding.referrer) body.referrer = this.pendingLanding.referrer;
    }
    if (body.surface === "mobile_app" && !body.app) throw new Error("A mobile_app session needs app");
    const response = await this.request<SessionResponse>("POST", "/sessions", { body, session: false });
    this.pendingLanding = undefined;
    const s = response.session;
    await this.storeSession({ id: s.id, token: s.token, expires_at: s.expires_at, country: body.country });
    return response;
  }

  /** The stored session, or a new one when there is none. */
  async ensureSession(input?: SessionInput): Promise<StoredSession> {
    const stored = await this.getStoredSession();
    if (stored) return stored;
    await this.createSession(input);
    return (await this.getStoredSession())!;
  }

  /** `GET /sessions/{id}`: the session's consent and pixel context. */
  async getSession(): Promise<SessionResponse> {
    const stored = await this.requireSession();
    return this.request<SessionResponse>("GET", `/sessions/${encodeURIComponent(stored.id)}`);
  }

  /** `PUT /sessions/{id}/consent`. */
  async updateConsent(consent: ConsentInput): Promise<SessionResponse> {
    const stored = await this.requireSession();
    return this.request<SessionResponse>("PUT", `/sessions/${encodeURIComponent(stored.id)}/consent`, { body: consent });
  }

  private async requireSession(): Promise<StoredSession> {
    const stored = await this.getStoredSession();
    if (!stored) throw new TringifyShopError(401, SESSION_REQUIRED, "Start a shopper session first (createSession).");
    return stored;
  }

  /**
   * Handles a link the app was opened with: parses it, and either starts a
   * session with it as `landing_url` or keeps it for the next session (see
   * `startSession`).
   */
  async handleOpenURL(url: string, options: HandleLinkOptions = {}): Promise<HandledLink | null> {
    const link = parseDeepLink(url, { storeDomain: options.storeDomain ?? this.storeDomain, mapPath: options.mapPath });
    if (!link) return null;
    const policy = options.startSession ?? "if-no-session";
    const hasSession = await this.hasSession();
    const start =
      policy === "always" || (policy === "if-attributed" && link.hasAttribution) || (policy === "if-no-session" && !hasSession);
    if (!start) {
      this.setPendingLanding(link.landingUrl, options.referrer);
      return { link };
    }
    const session = await this.createSession({ ...(options.session ?? {}), landing_url: link.landingUrl, referrer: options.referrer });
    return { link, session };
  }

  // ---- Events ---------------------------------------------------------------

  /** `POST /events`: at most 20 events. Use `EventQueue` to batch. */
  async sendEvents(events: EventInput[]): Promise<EventsResponse> {
    if (events.length === 0) return { events: [] };
    if (events.length > MAX_EVENTS_PER_REQUEST) throw new Error(`At most ${MAX_EVENTS_PER_REQUEST} events per call`);
    return this.request<EventsResponse>("POST", "/events", { body: { events } });
  }

  // ---- Catalog --------------------------------------------------------------

  getContext(query?: RequestOptions["query"]): Promise<Record<string, unknown>> {
    return this.request("GET", "/context", { query });
  }

  getProducts(query?: RequestOptions["query"]): Promise<{ products: Array<Record<string, unknown>>; [key: string]: unknown }> {
    return this.request("GET", "/products", { query });
  }

  getProduct(handle: string, query?: RequestOptions["query"]): Promise<Record<string, unknown>> {
    return this.request("GET", `/products/${encodeURIComponent(handle)}`, { query });
  }

  getProductRecommendations(handle: string, query?: RequestOptions["query"]): Promise<{ products: Array<Record<string, unknown>>; [key: string]: unknown }> {
    return this.request("GET", `/products/${encodeURIComponent(handle)}/recommendations`, { query });
  }

  getProductReviews(handle: string, query?: RequestOptions["query"]): Promise<Record<string, unknown>> {
    return this.request("GET", `/products/${encodeURIComponent(handle)}/reviews`, { query });
  }

  /**
   * `GET /routes`: what a store link names. Every url the API returns (a
   * product, a menu item, a filter or page link) is a path on the store's
   * permalinks; route it with this instead of matching paths yourself.
   * Answers `{ route: { type, handle?, content_type?, params?, redirect? } }`.
   */
  getRoute(path: string, query?: RequestOptions["query"]): Promise<{ route: StoreRoute }> {
    return this.request("GET", "/routes", { query: { ...(query ?? {}), path } });
  }

  /** `GET /menus/{handle}`: a menu tree; each item's `url` is a store link. */
  getMenu(handle: string, query?: RequestOptions["query"]): Promise<Record<string, unknown>> {
    return this.request("GET", `/menus/${encodeURIComponent(handle)}`, { query });
  }

  /** `GET /collections`, `/categories`, `/brands` or `/vendors`. */
  getList(kind: "collections" | "categories" | "brands" | "vendors", query?: RequestOptions["query"]): Promise<Record<string, unknown>> {
    return this.request("GET", `/${kind}`, { query });
  }

  /** One collection, category, brand or vendor with its products, `filters`, `sort` and `pagination`. */
  getListing(kind: "collections" | "categories" | "brands" | "vendors", handle: string, query?: RequestOptions["query"]): Promise<Record<string, unknown>> {
    return this.request("GET", `/${kind}/${encodeURIComponent(handle)}`, { query });
  }

  search(q: string, query?: RequestOptions["query"]): Promise<Record<string, unknown>> {
    return this.request("GET", "/search", { query: { ...(query ?? {}), q } });
  }

  searchSuggest(q: string, query?: RequestOptions["query"]): Promise<Record<string, unknown>> {
    return this.request("GET", "/search/suggest", { query: { ...(query ?? {}), q } });
  }

  getPages(query?: RequestOptions["query"]): Promise<Record<string, unknown>> {
    return this.request("GET", "/pages", { query });
  }

  getPage(slug: string, query?: RequestOptions["query"]): Promise<Record<string, unknown>> {
    return this.request("GET", `/pages/${encodeURIComponent(slug)}`, { query });
  }

  getPolicies(query?: RequestOptions["query"]): Promise<Record<string, unknown>> {
    return this.request("GET", "/policies", { query });
  }

  getBlog(query?: RequestOptions["query"]): Promise<Record<string, unknown>> {
    return this.request("GET", "/blog", { query });
  }

  /** Posts; filter with `category`, `tag`, `author` or `month`. */
  getBlogPosts(query?: RequestOptions["query"]): Promise<Record<string, unknown>> {
    return this.request("GET", "/blog/posts", { query });
  }

  getBlogPost(slug: string, query?: RequestOptions["query"]): Promise<Record<string, unknown>> {
    return this.request("GET", `/blog/posts/${encodeURIComponent(slug)}`, { query });
  }

  getBlogCategories(query?: RequestOptions["query"]): Promise<Record<string, unknown>> {
    return this.request("GET", "/blog/categories", { query });
  }

  /** Custom content: a type's entries (`GET /content/{type}`). */
  getContentList(type: string, query?: RequestOptions["query"]): Promise<Record<string, unknown>> {
    return this.request("GET", `/content/${encodeURIComponent(type)}`, { query });
  }

  getContentEntry(type: string, handle: string, query?: RequestOptions["query"]): Promise<Record<string, unknown>> {
    return this.request("GET", `/content/${encodeURIComponent(type)}/${encodeURIComponent(handle)}`, { query });
  }

  // ---- Cart -----------------------------------------------------------------

  getCart(): Promise<CartResponse> {
    return this.request("GET", "/cart");
  }

  /** `POST /cart/items`. One refused item adds nothing. */
  addToCart(items: CartItemInput[], options: { clientMutationId?: string } = {}): Promise<CartResponse> {
    return this.request("POST", "/cart/items", { body: { items, client_mutation_id: options.clientMutationId } });
  }

  /** `PATCH /cart/items/{line_id}`. Quantity 0 removes the line. */
  updateCartLine(lineId: string, change: { quantity?: number; properties?: Record<string, string> }, options: { clientMutationId?: string } = {}): Promise<CartResponse> {
    return this.request("PATCH", `/cart/items/${encodeURIComponent(lineId)}`, {
      body: { ...change, client_mutation_id: options.clientMutationId },
    });
  }

  removeCartLine(lineId: string): Promise<CartResponse> {
    return this.request("DELETE", `/cart/items/${encodeURIComponent(lineId)}`);
  }

  clearCart(): Promise<CartResponse> {
    return this.request("DELETE", "/cart");
  }

  /** `POST /cart/checkout`: a checkout session of the cart. Open its `checkout_url`. */
  checkoutCart(input: CartCheckoutInput = {}): Promise<CheckoutSessionResponse> {
    return this.request("POST", "/cart/checkout", { body: input });
  }

  // ---- Checkout sessions ----------------------------------------------------

  createCheckoutSession(input: CheckoutSessionInput, options: { idempotencyKey?: string } = {}): Promise<CheckoutSessionResponse> {
    return this.request("POST", "/checkout-sessions", { body: input, idempotencyKey: options.idempotencyKey });
  }

  getCheckoutSession(id: string): Promise<CheckoutSessionResponse> {
    return this.request("GET", `/checkout-sessions/${encodeURIComponent(id)}`);
  }

  updateCheckoutSession(id: string, input: CheckoutSessionInput): Promise<CheckoutSessionResponse> {
    return this.request("PATCH", `/checkout-sessions/${encodeURIComponent(id)}`, { body: input });
  }

  cancelCheckoutSession(id: string): Promise<CheckoutSessionResponse> {
    return this.request("POST", `/checkout-sessions/${encodeURIComponent(id)}/cancel`, { body: {} });
  }

  /** A one-time link that opens the checkout signed in as the session's customer. */
  createCheckoutSignInLink(id: string): Promise<SignInLink> {
    return this.request("POST", `/checkout-sessions/${encodeURIComponent(id)}/sign-in-link`, { body: {} });
  }

  // ---- Wishlist -------------------------------------------------------------

  getWishlist(): Promise<Record<string, unknown>> {
    return this.request("GET", "/wishlist");
  }

  addToWishlist(item: WishlistItemInput): Promise<Record<string, unknown>> {
    return this.request("POST", "/wishlist/items", { body: item });
  }

  removeFromWishlist(item: WishlistRemoveInput): Promise<Record<string, unknown>> {
    return this.request("DELETE", "/wishlist/items", { query: { ...item } });
  }

  clearWishlist(): Promise<Record<string, unknown>> {
    return this.request("DELETE", "/wishlist");
  }

  // ---- Customer accounts ----------------------------------------------------

  /** Sign-in options. Needs no session. */
  getCustomerSettings(): Promise<Record<string, unknown>> {
    return this.request("GET", "/customer/settings", { session: false });
  }

  /** `POST /customer/codes`: sends a sign-in code. */
  sendSignInCode(input: SignInCodeInput): Promise<{ expires_at?: string; expiry_minutes?: number; message?: string }> {
    return this.request("POST", "/customer/codes", { body: input });
  }

  /** `POST /customer/sign-in`. The session gets a new token, which is stored. */
  async signIn(input: SignInInput): Promise<SignInResponse> {
    const response = await this.request<SignInResponse>("POST", "/customer/sign-in", { body: input });
    await this.storeSession({ id: response.session.id, token: response.session.token, expires_at: response.session.expires_at });
    return response;
  }

  /** `POST /customer/sign-out`. Stores the token the session goes on with. */
  async signOut(): Promise<{ signed_out: boolean; session?: { id: string; token: string } }> {
    const response = await this.request<{ signed_out: boolean; session?: { id: string; token: string } }>("POST", "/customer/sign-out", { body: {} });
    const current = await this.getStoredSession();
    if (response.session?.token) {
      await this.storeSession({ id: response.session.id, token: response.session.token, expires_at: current?.expires_at });
    }
    return response;
  }

  getCustomer(): Promise<Record<string, unknown>> {
    return this.request("GET", "/customer");
  }

  updateCustomer(input: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.request("PATCH", "/customer", { body: input });
  }

  addCustomerContact(input: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.request("POST", "/customer/contacts", { body: input });
  }

  getAddressForm(query?: RequestOptions["query"]): Promise<Record<string, unknown>> {
    return this.request("GET", "/customer/address-form", { query });
  }

  getAddresses(query?: RequestOptions["query"]): Promise<Record<string, unknown>> {
    return this.request("GET", "/customer/addresses", { query });
  }

  createAddress(input: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.request("POST", "/customer/addresses", { body: input });
  }

  updateAddress(id: string, input: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.request("PATCH", `/customer/addresses/${encodeURIComponent(id)}`, { body: input });
  }

  deleteAddress(id: string): Promise<Record<string, unknown>> {
    return this.request("DELETE", `/customer/addresses/${encodeURIComponent(id)}`);
  }

  getOrders(query?: RequestOptions["query"]): Promise<Record<string, unknown>> {
    return this.request("GET", "/customer/orders", { query });
  }

  getOrder(id: string): Promise<Record<string, unknown>> {
    return this.request("GET", `/customer/orders/${encodeURIComponent(id)}`);
  }

  getGiftCards(query?: RequestOptions["query"]): Promise<Record<string, unknown>> {
    return this.request("GET", "/customer/gift-cards", { query });
  }

  getStoreCredit(query?: RequestOptions["query"]): Promise<Record<string, unknown>> {
    return this.request("GET", "/customer/store-credit", { query });
  }

  getPrivacyRequests(query?: RequestOptions["query"]): Promise<Record<string, unknown>> {
    return this.request("GET", "/customer/privacy-requests", { query });
  }

  createPrivacyRequest(requestType: "export" | "deletion"): Promise<Record<string, unknown>> {
    return this.request("POST", "/customer/privacy-requests", { body: { request_type: requestType } });
  }

  /** Buy again: adds an order's lines to the cart at today's prices. */
  reorder(orderID: string, clientMutationID?: string): Promise<Record<string, unknown>> {
    return this.request("POST", `/customer/orders/${encodeURIComponent(orderID)}/reorder`, { body: clientMutationID ? { client_mutation_id: clientMutationID } : {} });
  }

  /** A 24-hour link to the store's review page for a delivered order. */
  getReviewLink(orderID: string): Promise<Record<string, unknown>> {
    return this.request("POST", `/customer/orders/${encodeURIComponent(orderID)}/review-link`, { body: {} });
  }

  // ---- Help (cases) ---------------------------------------------------------

  getCases(query?: RequestOptions["query"]): Promise<Record<string, unknown>> {
    return this.request("GET", "/cases", { query });
  }

  getCase(number: number | string): Promise<Record<string, unknown>> {
    return this.request("GET", `/cases/${encodeURIComponent(String(number))}`);
  }

  openCase(input: { subject: string; body: string; order_id?: string }): Promise<Record<string, unknown>> {
    return this.request("POST", "/cases", { body: input });
  }

  replyToCase(number: number | string, body: string): Promise<Record<string, unknown>> {
    return this.request("POST", `/cases/${encodeURIComponent(String(number))}/messages`, { body: { body } });
  }

  // ---- Back in stock and partner scripts ------------------------------------

  /** Notify me: the store tells the shopper once the product or variant is back. */
  requestRestock(input: { product_id: number; variant_id?: number; contact_type?: "email" | "phone"; email?: string; phone?: string }): Promise<Record<string, unknown>> {
    return this.request("POST", "/restock-requests", { body: input });
  }

  /** Vendor scripts the store's apps set up (Klarna messaging), to render as the theme does. */
  getPartnerScripts(): Promise<Record<string, unknown>> {
    return this.request("GET", "/partner-scripts");
  }

  // ---- App surfaces ---------------------------------------------------------

  /** `POST /surface-launches`: an app surface to load in a WebView (`url`). */
  createSurfaceLaunch(input: SurfaceLaunchInput): Promise<SurfaceLaunch> {
    return this.request("POST", "/surface-launches", { body: input });
  }
}
