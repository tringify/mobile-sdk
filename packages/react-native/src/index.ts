// React Native bindings. `SurfaceWebView` lives at
// "@tringify/mobile-sdk-react-native/surface-webview" so apps without
// react-native-webview can use everything else.
export * from "@tringify/mobile-sdk";
export { asyncStorageAdapter } from "./storage";
export type { AsyncStorageLike } from "./storage";
export { collectAppContext } from "./appContext";
export type { AppInfoSources } from "./appContext";
export { flushOnBackground, useFlushOnBackground, listenForLinks, useLinkListener } from "./lifecycle";
export type { LinkListenerOptions } from "./lifecycle";
