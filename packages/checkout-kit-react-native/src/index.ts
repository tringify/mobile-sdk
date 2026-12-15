// Tringify Checkout Kit for React Native: hosted checkout in the native sheet
// (TringifyCheckoutKit on iOS, tringify-checkout-kit on Android).
import { NativeEventEmitter, NativeModules, Platform, type EmitterSubscription } from "react-native";
import type { CartCheckoutInput, CheckoutSession, SignInLink, TringifyShopClient } from "@tringify/mobile-sdk";

export const CHECKOUT_KIT_PROTOCOL = "tringify-checkout-kit/1";
export const CHECKOUT_KIT_PARAMETER = "checkout_kit";

export type CheckoutColorScheme = "light" | "dark" | "automatic";

export interface CheckoutOptions {
  /** Light, dark or the system's (default). The page follows it through `prefers-color-scheme`. */
  colorScheme?: CheckoutColorScheme;
  /** `#RRGGBB` or `#RRGGBBAA`: buttons, progress and the in-app browser. */
  tintColor?: string;
  /** The sheet's title. Default "Checkout". */
  title?: string;
  /** Ask before closing while a checkout or payment page shows and the order is not placed. Default true. */
  confirmDismiss?: boolean;
  leaveConfirmation?: { title?: string; message?: string; leave?: string; stay?: string };
  /** Seconds a preloaded checkout can be reused. Default 300. */
  preloadLifetime?: number;
  /** Hosts whose pages stay in the sheet (`*.example.com` or `pay.example.com`). Replaces the default list. */
  gatewayHosts?: string[];
  /** Treat 3-D Secure / ACS hosts as gateways. Default true. */
  threeDSHostsAreGateways?: boolean;
  /** The close button's accessibility label (Android). Default "Close". */
  closeLabel?: string;
}

export type CheckoutPage = "checkout" | "payment_status" | "confirmation" | "order_status" | "payment_link" | (string & {});

export interface CheckoutLoadedEvent {
  page: CheckoutPage;
}

export interface CheckoutCompletedEvent {
  orderId: string;
  orderNumber: string;
  /** A decimal string, for example "1499.00". */
  total: string;
  currency: string;
}

export type CheckoutCancelledEvent = Record<string, never>;

export type CheckoutErrorCode = "checkout_expired" | "page_error" | "network_error" | "app_not_installed" | (string & {});

export interface CheckoutErrorEvent {
  code: CheckoutErrorCode;
  /** HTTP status for `page_error`; the platform's error code for `network_error`. */
  status?: number;
  message: string;
  /** The sheet stays usable (`app_not_installed`: the shopper can pick another way to pay). */
  recoverable: boolean;
  /** The payment app link that no installed app opens (`app_not_installed`). */
  url?: string;
}

export interface CheckoutPixelEvent {
  /** `begin_checkout`, `payment_info_added`, `purchase`, … */
  type: string;
  /** The ID the store recorded: send it with the same event to other SDKs to deduplicate. */
  eventId: string;
}

/** How the shopper left the confirmation or order status page; checkout closes. */
export interface CheckoutExitEvent {
  /** `continue_shopping` (Continue shopping or the store logo) or `view_order` (View in your account). */
  action: "continue_shopping" | "view_order";
  orderId?: string;
}

export interface CheckoutEventMap {
  loaded: CheckoutLoadedEvent;
  completed: CheckoutCompletedEvent;
  /** Dismissed before the order was placed. */
  cancelled: CheckoutCancelledEvent;
  error: CheckoutErrorEvent;
  pixel: CheckoutPixelEvent;
  exit: CheckoutExitEvent;
}

export type CheckoutEventType = keyof CheckoutEventMap;

export interface CheckoutSubscription {
  remove(): void;
}

interface NativeCheckoutKit {
  preload(url: string): Promise<void>;
  present(url: string, options: CheckoutOptions): Promise<void>;
  invalidatePreload(): Promise<void>;
  dismissSheet(): Promise<void>;
  addListener(eventName: string): void;
  removeListeners(count: number): void;
}

const NATIVE_EVENT = "TringifyCheckoutKitEvent";
const LINKING_ERROR =
  "@tringify/checkout-kit-react-native is not linked. Rebuild the app after installing it" +
  (Platform.OS === "ios" ? " and running pod install (with the TringifyCheckoutKit pod in the Podfile)." : ".");

const nativeModule: NativeCheckoutKit | undefined = NativeModules.TringifyCheckoutKit;

function native(): NativeCheckoutKit {
  if (!nativeModule) throw new Error(LINKING_ERROR);
  return nativeModule;
}

type Handlers = { [K in CheckoutEventType]: Set<(event: CheckoutEventMap[K]) => void> };

const handlers: Handlers = {
  loaded: new Set(),
  completed: new Set(),
  cancelled: new Set(),
  error: new Set(),
  pixel: new Set(),
  exit: new Set(),
};

let emitter: NativeEventEmitter | null = null;
let nativeSubscription: EmitterSubscription | null = null;

function listenerCount(): number {
  return Object.values(handlers).reduce((total, set) => total + set.size, 0);
}

function emit<K extends CheckoutEventType>(type: K, event: CheckoutEventMap[K]): void {
  for (const handler of handlers[type]) handler(event);
}

function text(value: unknown): string {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

function dispatch(body: unknown): void {
  if (!body || typeof body !== "object") return;
  const event = body as Record<string, unknown>;
  switch (event.type) {
    case "loaded":
      emit("loaded", { page: text(event.page) });
      break;
    case "completed":
      emit("completed", {
        orderId: text(event.orderId),
        orderNumber: text(event.orderNumber),
        total: text(event.total),
        currency: text(event.currency),
      });
      break;
    case "cancelled":
      emit("cancelled", {});
      break;
    case "error":
      emit("error", {
        code: text(event.code),
        status: typeof event.status === "number" ? event.status : undefined,
        message: text(event.message),
        recoverable: event.recoverable === true,
        url: typeof event.url === "string" ? event.url : undefined,
      });
      break;
    case "pixel":
      emit("pixel", { type: text(event.eventType), eventId: text(event.eventId) });
      break;
    case "exit":
      if (event.action === "continue_shopping" || event.action === "view_order") {
        emit("exit", { action: event.action, orderId: typeof event.orderId === "string" ? event.orderId : undefined });
      }
      break;
  }
}

/**
 * Listens to the sheet: `loaded`, `completed` (once per order), `cancelled`
 * (closed before the order was placed), `error` and `pixel`.
 */
export function addEventListener<K extends CheckoutEventType>(
  type: K,
  listener: (event: CheckoutEventMap[K]) => void,
): CheckoutSubscription {
  const nativeKit = native();
  handlers[type].add(listener);
  if (!nativeSubscription) {
    emitter ??= new NativeEventEmitter(Platform.OS === "ios" ? nativeKit : undefined);
    nativeSubscription = emitter.addListener(NATIVE_EVENT, dispatch);
  }
  let removed = false;
  return {
    remove() {
      if (removed) return;
      removed = true;
      handlers[type].delete(listener);
      if (listenerCount() === 0 && nativeSubscription) {
        nativeSubscription.remove();
        nativeSubscription = null;
      }
    },
  };
}

/**
 * Loads the checkout in a hidden web view, so `present` with the same URL shows
 * it at once. Another URL, or one older than `preloadLifetime`, loads again.
 */
export function preload(url: string): Promise<void> {
  return native().preload(url);
}

/** Opens the checkout URL (or sign-in link) in the native sheet. Resolves once it is on screen. */
export function present(url: string, options: CheckoutOptions = {}): Promise<void> {
  return native().present(url, options);
}

/** Drops the preloaded checkout (for example when the cart changes). */
export function invalidate(): Promise<void> {
  return native().invalidatePreload();
}

/** Closes the sheet. `cancelled` follows unless the order was placed. */
export function dismiss(): Promise<void> {
  return native().dismissSheet();
}

/**
 * `POST /cart/checkout`, then checkout. A signed-in shopper opens it signed in
 * (a one-time link from `POST /checkout-sessions/{id}/sign-in-link`); a guest
 * opens its `checkout_url`.
 */
export async function presentCheckout(
  client: TringifyShopClient,
  input: CartCheckoutInput = {},
  options: CheckoutOptions = {},
): Promise<CheckoutSession> {
  const { checkout_session } = await client.checkoutCart(input);
  if (!checkout_session.checkout_url) {
    throw new Error(`Checkout session ${checkout_session.id} has no checkout_url (status ${checkout_session.status}).`);
  }
  if (checkout_session.signed_in) {
    const link = await client.createCheckoutSignInLink(checkout_session.id);
    await present(link.url, options);
    return checkout_session;
  }
  await present(checkout_session.checkout_url, options);
  return checkout_session;
}

/**
 * Opens a checkout session signed in as the session's customer: a one-time link
 * from `POST /checkout-sessions/{id}/sign-in-link`, opened in the sheet.
 */
export async function presentSignedInCheckout(
  client: TringifyShopClient,
  checkoutSessionId: string,
  options: CheckoutOptions = {},
): Promise<SignInLink> {
  const link = await client.createCheckoutSignInLink(checkoutSessionId);
  await present(link.url, options);
  return link;
}

/** The URL the sheet loads: `checkout_kit=1` added to the query. */
export function withCheckoutKitParameter(url: string): string {
  const hashAt = url.indexOf("#");
  const hash = hashAt >= 0 ? url.slice(hashAt) : "";
  const base = hashAt >= 0 ? url.slice(0, hashAt) : url;
  const queryAt = base.indexOf("?");
  const path = queryAt >= 0 ? base.slice(0, queryAt) : base;
  const kept = (queryAt >= 0 ? base.slice(queryAt + 1) : "")
    .split("&")
    .filter((part) => part !== "" && part !== CHECKOUT_KIT_PARAMETER && !part.startsWith(`${CHECKOUT_KIT_PARAMETER}=`));
  return `${path}?${[...kept, `${CHECKOUT_KIT_PARAMETER}=1`].join("&")}${hash}`;
}

export type CheckoutKitMessage =
  | { type: "checkout:loaded"; data: { page: CheckoutPage } }
  | { type: "checkout:completed"; data: { order_id: string; order_number: string; total: string; currency: string } }
  | { type: "checkout:error"; data: { code: string; status: number } }
  | { type: "checkout:pixel"; data: { type: string; event_id: string } };

/**
 * Reads a bridge message posted to `window.ReactNativeWebView` (for apps that
 * show checkout in their own react-native-webview instead of the sheet). Check
 * the message came from the checkout's origin and main frame before acting on it.
 */
export function parseCheckoutKitMessage(data: string): CheckoutKitMessage | null {
  let message: unknown;
  try {
    message = JSON.parse(data);
  } catch {
    return null;
  }
  if (!message || typeof message !== "object") return null;
  const { protocol, type, data: payload } = message as Record<string, unknown>;
  if (protocol !== CHECKOUT_KIT_PROTOCOL || typeof type !== "string") return null;
  const fields = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  switch (type) {
    case "checkout:loaded":
      return { type, data: { page: text(fields.page) } };
    case "checkout:completed":
      return {
        type,
        data: {
          order_id: text(fields.order_id),
          order_number: text(fields.order_number),
          total: text(fields.total),
          currency: text(fields.currency),
        },
      };
    case "checkout:error":
      return { type, data: { code: text(fields.code) || "page_error", status: typeof fields.status === "number" ? fields.status : 0 } };
    case "checkout:pixel":
      return { type, data: { type: text(fields.type), event_id: text(fields.event_id) } };
    default:
      return null;
  }
}
