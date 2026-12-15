export { TringifyShopClient, API_VERSION, MAX_EVENTS_PER_REQUEST, parseStoreLink } from "./client.js";
export type { ClientOptions, RequestOptions, HandleLinkOptions, HandledLink, LinkSessionPolicy, StoreRoute } from "./client.js";
export { TringifyShopError, SESSION_REQUIRED } from "./errors.js";
export { MemoryStorage } from "./storage.js";
export type { SessionStorage } from "./storage.js";
export { EventQueue } from "./events.js";
export type { EventQueueOptions, PageViewInput } from "./events.js";
export {
  LANDING_PARAMETERS,
  CLICK_ID_PARAMETERS,
  UTM_PARAMETERS,
  LANDING_VALUE_MAX,
  splitURL,
  parseQuery,
  parseLandingParams,
  hasLandingParams,
  parseDeepLink,
  toStoreURL,
} from "./landing.js";
export type { LandingParameter, LandingParams, DeepLink, DeepLinkOptions, ParsedURL, UTMParameter, ParameterClass } from "./landing.js";
export {
  CONSENT_PURPOSES,
  ADVERTISING_PURPOSES,
  consentFromATT,
  consentFromAndroidAdId,
  normalizeAdvertisingId,
} from "./consent.js";
export type { ConsentChoices, ConsentMapping, TrackingAuthorizationStatus } from "./consent.js";
export {
  SURFACE_HOST_ORIGIN,
  SURFACE_PROTOCOL,
  IOS_MESSAGE_HANDLER,
  ANDROID_JS_INTERFACE,
  SURFACE_ACTION_ADD_LINES,
  SURFACE_ACTION_BUY_NOW,
  parseSurfaceMessage,
  cartItemsFromArtifacts,
  checkoutLinesFromArtifacts,
  addLineArtifactsToCart,
  applyLineArtifacts,
  surfaceHostScript,
} from "./surfaces.js";
export type { SurfaceMessage, SurfaceEventType, SurfaceResult, SurfaceHostCommand } from "./surfaces.js";
export type * from "./types.js";
