// App surfaces in a WebView.
//
// `POST /surface-launches` answers a URL on the surface host
// (https://bridge.tringify.com). Loaded in a WebView, the host opens the
// app's frame and posts its results to the native side:
//
//   - React Native WebView: window.ReactNativeWebView.postMessage(JSON string)
//   - iOS WKWebView:        window.webkit.messageHandlers.tringifySurface (object)
//   - Android WebView:      window.TringifySurface.postMessage(JSON string)
//
// A `surface-host:line-artifacts` message carries signed lines that go into
// the cart (`line_artifact` on `POST /cart/items`) or a checkout session.
// A `surface-host:cart-changed` message says the app changed its own lines
// in the shopper's cart (cart.update_lines / cart.remove_lines): reload it.
// Every other result is a `surface-host:event` (resize, presentation, toast,
// navigate, empty, scroll-into-view).

import type { TringifyShopClient } from "./client.js";
import type { CartResponse, CheckoutLineInput, CheckoutSessionResponse, LineArtifact } from "./types.js";

export const SURFACE_HOST_ORIGIN = "https://bridge.tringify.com";
export const SURFACE_PROTOCOL = "tringify-surface-host/1";
/** The name of the iOS script message handler the host posts to. */
export const IOS_MESSAGE_HANDLER = "tringifySurface";
/** The name of the Android JavaScript interface the host posts to. */
export const ANDROID_JS_INTERFACE = "TringifySurface";

export const SURFACE_ACTION_ADD_LINES = "cart.add_lines";
export const SURFACE_ACTION_BUY_NOW = "checkout.buy_now";
export const SURFACE_ACTION_CART_READ = "cart.read";
export const SURFACE_ACTION_UPDATE_LINES = "cart.update_lines";
export const SURFACE_ACTION_REMOVE_LINES = "cart.remove_lines";

export type SurfaceEventType = "resize" | "presentation" | "toast" | "navigate" | "empty" | "scroll-into-view";

export type SurfaceMessage =
  | {
      kind: "line-artifacts";
      launchId: string;
      /** `cart.add_lines` or `checkout.buy_now`. */
      action: string;
      lineArtifacts: LineArtifact[];
    }
  | {
      kind: "cart-changed";
      launchId: string;
      /** `cart.update_lines` or `cart.remove_lines`. */
      action: string;
    }
  | {
      kind: "event";
      launchId: string;
      type: SurfaceEventType | string;
      /** resize: {height, width?}; presentation: {mode}; toast: {message, ok}; navigate: {url}; scroll-into-view: {offset_y}. */
      data: Record<string, unknown>;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function artifactOf(raw: unknown): LineArtifact | null {
  if (!isRecord(raw) || typeof raw.token !== "string" || !raw.token) return null;
  const productID = Number(raw.product_id);
  const quantity = Number(raw.quantity);
  if (!Number.isFinite(productID) || productID <= 0 || !Number.isFinite(quantity) || quantity <= 0) return null;
  const variant = raw.variant_id === null || raw.variant_id === undefined ? null : Number(raw.variant_id);
  const properties: Record<string, string> = {};
  if (isRecord(raw.properties)) {
    for (const [key, value] of Object.entries(raw.properties)) if (typeof value === "string") properties[key] = value;
  }
  return {
    token: raw.token,
    product_id: productID,
    variant_id: variant !== null && Number.isFinite(variant) && variant > 0 ? variant : null,
    quantity,
    properties,
    expires_at: typeof raw.expires_at === "string" ? raw.expires_at : undefined,
  };
}

/**
 * Reads a message the surface host posted (a JSON string or an object).
 * Null for anything else, so it is safe to call on every WebView message.
 */
export function parseSurfaceMessage(raw: unknown): SurfaceMessage | null {
  let message: unknown = raw;
  if (typeof raw === "string") {
    try {
      message = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!isRecord(message) || message.protocol !== SURFACE_PROTOCOL) return null;
  const launchId = typeof message.launch_id === "string" ? message.launch_id : "";
  if (message.__tf === "surface-host:line-artifacts") {
    if (!Array.isArray(message.line_artifacts)) return null;
    const lineArtifacts: LineArtifact[] = [];
    for (const item of message.line_artifacts) {
      const artifact = artifactOf(item);
      if (!artifact) return null;
      lineArtifacts.push(artifact);
    }
    return { kind: "line-artifacts", launchId, action: typeof message.action === "string" ? message.action : "", lineArtifacts };
  }
  if (message.__tf === "surface-host:cart-changed") {
    return { kind: "cart-changed", launchId, action: typeof message.action === "string" ? message.action : "" };
  }
  if (message.__tf === "surface-host:event" && typeof message.type === "string") {
    return { kind: "event", launchId, type: message.type, data: isRecord(message.data) ? message.data : {} };
  }
  return null;
}

/** Cart items for `POST /cart/items` from line artifacts. */
export function cartItemsFromArtifacts(artifacts: LineArtifact[]) {
  return artifacts.map((a) => ({
    product_id: a.product_id,
    ...(a.variant_id ? { variant_id: a.variant_id } : {}),
    quantity: a.quantity,
    line_artifact: a.token,
  }));
}

/** Checkout session lines from line artifacts. */
export function checkoutLinesFromArtifacts(artifacts: LineArtifact[]): CheckoutLineInput[] {
  return artifacts.map((a) => ({
    product_id: a.product_id,
    ...(a.variant_id ? { variant_id: a.variant_id } : {}),
    quantity: a.quantity,
    line_artifact: a.token,
  }));
}

/** Puts an app surface's lines in the shopper's cart. */
export function addLineArtifactsToCart(client: TringifyShopClient, artifacts: LineArtifact[]): Promise<CartResponse> {
  return client.addToCart(cartItemsFromArtifacts(artifacts));
}

export interface SurfaceResult {
  /** Set after `cart.add_lines`. */
  cart?: CartResponse;
  /** Set after `checkout.buy_now`: open `checkout_session.checkout_url` in an in-app browser. */
  checkout?: CheckoutSessionResponse;
}

/**
 * Acts on a line-artifacts message: `cart.add_lines` adds the lines to the
 * cart; `checkout.buy_now` opens a checkout session of just those lines.
 */
export async function applyLineArtifacts(
  client: TringifyShopClient,
  message: Extract<SurfaceMessage, { kind: "line-artifacts" }>,
): Promise<SurfaceResult> {
  if (message.action === SURFACE_ACTION_BUY_NOW) {
    return { checkout: await client.createCheckoutSession({ lines: checkoutLinesFromArtifacts(message.lineArtifacts) }) };
  }
  return { cart: await addLineArtifactsToCart(client, message.lineArtifacts) };
}

/** Messages the native side may send back to the app (the page changed, the cart changed, close an overlay). */
export type SurfaceHostCommand =
  | { __tf: "surface-host:context"; context: { variant_id: number | null } }
  | { __tf: "surface-host:cart-changed" }
  | { __tf: "surface-host:presentation-cancel" };

/** JavaScript to run in the WebView (injectJavaScript / evaluateJavascript) to send a command to the host. */
export function surfaceHostScript(command: SurfaceHostCommand): string {
  return `window.tringifySurfaceHost&&window.tringifySurfaceHost.send(${JSON.stringify(command)});true;`;
}
