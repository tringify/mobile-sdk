// Request and response shapes of the Shopper API (version 2026-11) that the
// SDK reads or writes. Fields the SDK does not interpret stay open
// (`[key: string]: unknown`), so new fields reach the app untouched.

export type ConsentPurpose =
  | "analytics"
  | "advertising"
  | "advertising_data"
  | "personalized_advertising"
  | "personalization";

/** The consent body of `POST /sessions` and `PUT /sessions/{id}/consent`. */
export interface ConsentInput {
  /** `false` withdraws every purpose. Defaults to `true` on the server. */
  given?: boolean;
  /** The purposes the shopper allows. Purposes not listed are refused. */
  purposes: ConsentPurpose[];
  /**
   * IDFA or Android advertising ID. Kept only while `advertising` is allowed;
   * an empty string removes it. Mobile app sessions only.
   */
  advertising_id?: string;
}

export interface ConsentState {
  banner_required: boolean;
  given: boolean;
  purposes: Record<ConsentPurpose, boolean>;
  [key: string]: unknown;
}

/** The app a `mobile_app` session runs in. */
export interface AppContext {
  platform: "ios" | "android";
  /** Bundle ID or application ID, such as `com.example.shop`. */
  app_id: string;
  app_version?: string;
  app_build?: string;
  os_version?: string;
  device_model?: string;
  locale?: string;
  timezone?: string;
  advertising_id?: string;
}

export interface SessionInput {
  country?: string;
  language?: string;
  /** The https page the shopper landed on; UTM tags and click IDs are read from it. */
  landing_url?: string;
  referrer?: string;
  consent?: ConsentInput;
  /** `mobile_app` requires `app`. Leave empty for the key's own surface. */
  surface?: "mobile_app" | string;
  app?: AppContext;
}

export interface Session {
  id: string;
  token: string;
  browser_id?: string;
  surface?: string;
  expires_at?: string;
  consent?: ConsentState;
  [key: string]: unknown;
}

export interface SessionResponse {
  session: Session;
  context?: Record<string, unknown>;
  pixel_context?: Record<string, unknown>;
  [key: string]: unknown;
}

/** What the SDK keeps between launches. */
export interface StoredSession {
  id: string;
  token: string;
  expires_at?: string;
  /** The country the session was created with. */
  country?: string;
}

export type EventType =
  | "page_view"
  | "product_viewed"
  | "search"
  | "rec_impression"
  | "rec_click"
  | "newsletter_signup"
  | "contact_submitted";

export interface EventInput {
  type: EventType;
  /** The page the event happened on: the https URL of the same page on the store. */
  url?: string;
  payload?: Record<string, unknown>;
}

export interface AcceptedEvent {
  type: EventType;
  /** The ID the store recorded. Pass it to other SDKs as their event ID to deduplicate. */
  event_id: string;
  /** The event as the store's pixels receive it, when it has one. */
  event?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface EventsResponse {
  events: AcceptedEvent[];
}

export interface Money {
  amount: string;
  currency: string;
  display: string;
}

export interface Message {
  code: string;
  message: string;
  field?: string;
  params?: Record<string, unknown>;
}

export interface CartItemInput {
  product_id: number;
  variant_id?: number;
  quantity?: number;
  properties?: Record<string, string>;
  gift_card_recipient?: Record<string, unknown>;
  /** A signed line from an app surface (`surface-host:line-artifacts`). */
  line_artifact?: string;
}

export interface CartLine {
  id: string;
  product_id: number;
  variant_id: number | null;
  handle?: string;
  title: string;
  variant_title?: string;
  image_url?: string;
  /** The shopper's design on a line an app added (a six-hour link); show it in place of image_url. */
  thumbnail_url?: string;
  quantity: number;
  unit_price: Money | null;
  line_price: Money | null;
  properties?: Record<string, string>;
  artifact?: { property_key: string; artifact_id: string };
  available: boolean;
  message?: Message;
  [key: string]: unknown;
}

export interface Cart {
  id: string | null;
  currency: string;
  lines: CartLine[];
  subtotal: Money;
  item_count: number;
  updated_at: string | null;
  [key: string]: unknown;
}

export interface CartResponse {
  cart: Cart;
  context?: Record<string, unknown>;
}

export interface Address {
  [key: string]: unknown;
}

export interface CartCheckoutInput {
  country?: string;
  email?: string;
  phone?: string;
  shipping_address?: Address;
  discount_code?: string;
}

export interface CheckoutLineInput {
  product_id: number;
  variant_id?: number;
  quantity: number;
  properties?: Record<string, string>;
  gift_card_recipient?: Record<string, unknown>;
  line_artifact?: string;
}

export interface CheckoutSessionInput {
  country?: string;
  language?: string;
  lines?: CheckoutLineInput[];
  email?: string;
  phone?: string;
  shipping_address?: Address;
  shipping_option_id?: string;
  pickup_location_id?: string;
  discount_code?: string;
}

export type CheckoutStatus =
  | "open"
  | "ready_for_payment"
  | "handed_off"
  | "completed"
  | "expired"
  | "cancelled";

export interface CheckoutSession {
  id: string;
  status: CheckoutStatus;
  surface: string;
  lines: Array<Record<string, unknown>>;
  totals: Record<string, unknown> | null;
  messages: Message[];
  requirements: string[];
  signed_in: boolean;
  /** Open it in an in-app browser; the shopper pays in hosted checkout. */
  checkout_url: string | null;
  order_id: string | null;
  created_at: string;
  updated_at: string;
  expires_at: string;
  [key: string]: unknown;
}

export interface CheckoutSessionResponse {
  checkout_session: CheckoutSession;
  context?: Record<string, unknown>;
}

export interface SignInLink {
  url: string;
  expires_at: string;
}

export interface SignInCodeInput {
  /** `email` or `phone`; inferred from the contact when omitted. */
  provider?: "email" | "phone";
  email?: string;
  phone_number?: string;
}

export interface SignInInput extends SignInCodeInput {
  code: string;
  first_name?: string;
  last_name?: string;
  accepts_marketing?: boolean;
  accepts_text_marketing?: boolean;
}

export interface SignInResponse {
  session: { id: string; token: string; expires_at: string };
  customer: Record<string, unknown>;
  new_customer: boolean;
  message?: string;
  context?: Record<string, unknown>;
}

export interface WishlistItemInput {
  product_id: number;
  variant_id?: number;
  properties?: Record<string, string>;
  client_mutation_id?: string;
}

export interface WishlistRemoveInput {
  product_id?: number;
  variant_id?: number;
  identity_hash?: string;
}

export interface SurfaceLaunchInput {
  app_id: string;
  surface_key: string;
  product_id: number;
  variant_id?: number;
  surface_group_id?: string;
  /** Leave empty in a native WebView. */
  embed_origin?: string;
  country?: string;
  language?: string;
}

export interface SurfaceLaunch {
  launch_id: string;
  /** Load it in a WebView. */
  url: string;
  expires_at: string;
  launch_expires_at?: string;
  host_origin: string;
  protocol: string;
  surface: {
    app_id: string;
    surface_key: string;
    presentation?: string;
    height?: number;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface LineArtifact {
  token: string;
  product_id: number;
  variant_id: number | null;
  quantity: number;
  properties: Record<string, string>;
  expires_at?: string;
}

export interface ErrorBody {
  error: {
    code: string;
    message: string;
    field?: string;
    params?: Record<string, unknown>;
  };
}
