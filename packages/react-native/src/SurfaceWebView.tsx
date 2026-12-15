import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import { WebView, type WebViewMessageEvent, type WebViewNavigation } from "react-native-webview";
import {
  SURFACE_HOST_ORIGIN,
  applyLineArtifacts,
  parseSurfaceMessage,
  surfaceHostScript,
  type CartResponse,
  type CheckoutSessionResponse,
  type SurfaceHostCommand,
  type SurfaceLaunch,
  type SurfaceLaunchInput,
  type SurfaceMessage,
  type TringifyShopClient,
} from "@tringify/mobile-sdk";

export interface SurfaceWebViewProps {
  client: TringifyShopClient;
  /** A launch you created (`client.createSurfaceLaunch`), or the input to create one on mount. */
  launch: SurfaceLaunch | SurfaceLaunchInput;
  /** The app changed the cart: added lines (`cart.add_lines`), or changed or removed its own (`cart.update_lines`, `cart.remove_lines`). */
  onCartChanged?: (cart: CartResponse) => void;
  /** Buy now (`checkout.buy_now`): open `url` in an in-app browser. */
  onCheckoutURL?: (url: string, checkout: CheckoutSessionResponse) => void;
  /** Every host event: resize, presentation, toast, navigate, empty, scroll-into-view. */
  onEvent?: (event: Extract<SurfaceMessage, { kind: "event" }>) => void;
  onError?: (error: unknown) => void;
  /** Size the view to the app's reported height. Default true. */
  autoHeight?: boolean;
  /** Height before the app reports one. Default: the surface's declared height, else 320. */
  initialHeight?: number;
  style?: StyleProp<ViewStyle>;
}

export interface SurfaceWebViewHandle {
  /** Tells the app the page changed, the cart changed, or an overlay should close. */
  send(command: SurfaceHostCommand): void;
}

function isLaunch(value: SurfaceLaunch | SurfaceLaunchInput): value is SurfaceLaunch {
  return typeof (value as SurfaceLaunch).url === "string";
}

/**
 * An app's storefront surface in a WebView. The signed lines it returns go to
 * the cart, or, for buy now, to a checkout session whose `checkout_url` is
 * handed to `onCheckoutURL`.
 */
export const SurfaceWebView = forwardRef<SurfaceWebViewHandle, SurfaceWebViewProps>(function SurfaceWebView(props, ref) {
  const { client, launch, onCartChanged, onCheckoutURL, onEvent, onError, autoHeight = true, initialHeight, style } = props;
  // The class's props default to `WebViewProps & undefined`, so name its type argument.
  const webView = useRef<WebView<object>>(null);
  const [resolved, setResolved] = useState<SurfaceLaunch | null>(isLaunch(launch) ? launch : null);
  const [height, setHeight] = useState<number>(initialHeight ?? (isLaunch(launch) ? launch.surface.height : undefined) ?? 320);
  const callbacks = useRef({ onCartChanged, onCheckoutURL, onEvent, onError });
  callbacks.current = { onCartChanged, onCheckoutURL, onEvent, onError };

  const launchKey = isLaunch(launch) ? launch.url : JSON.stringify(launch);
  useEffect(() => {
    if (isLaunch(launch)) {
      setResolved(launch);
      return undefined;
    }
    let cancelled = false;
    setResolved(null);
    client.createSurfaceLaunch(launch).then(
      (created) => {
        if (cancelled) return;
        setResolved(created);
        if (initialHeight === undefined && created.surface.height) setHeight(created.surface.height);
      },
      (error) => !cancelled && callbacks.current.onError?.(error),
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, launchKey]);

  const send = useCallback((command: SurfaceHostCommand) => {
    webView.current?.injectJavaScript(surfaceHostScript(command));
  }, []);
  useImperativeHandle(ref, () => ({ send }), [send]);

  const onMessage = useCallback(
    (event: WebViewMessageEvent) => {
      const message = parseSurfaceMessage(event.nativeEvent.data);
      if (!message) return;
      if (message.kind === "event") {
        if (autoHeight && message.type === "resize" && typeof message.data.height === "number" && message.data.height > 0) {
          setHeight(message.data.height);
        }
        callbacks.current.onEvent?.(message);
        return;
      }
      if (message.kind === "cart-changed") {
        client.getCart().then(
          (cart) => callbacks.current.onCartChanged?.(cart),
          (error) => callbacks.current.onError?.(error),
        );
        return;
      }
      applyLineArtifacts(client, message).then(
        (result) => {
          if (result.cart) {
            send({ __tf: "surface-host:cart-changed" });
            callbacks.current.onCartChanged?.(result.cart);
          }
          const url = result.checkout?.checkout_session.checkout_url;
          if (result.checkout && url) callbacks.current.onCheckoutURL?.(url, result.checkout);
        },
        (error) => callbacks.current.onError?.(error),
      );
    },
    [autoHeight, client, send],
  );

  if (!resolved) return null;
  return (
    <WebView<object>
      ref={webView}
      source={{ uri: resolved.url }}
      originWhitelist={["https://*"]}
      onMessage={onMessage}
      // The host page stays on the surface host; the app's frame lives inside it.
      onShouldStartLoadWithRequest={(request: WebViewNavigation & { isTopFrame?: boolean }) => request.isTopFrame === false || request.url.startsWith(SURFACE_HOST_ORIGIN + "/")}
      javaScriptEnabled
      domStorageEnabled
      setSupportMultipleWindows={false}
      scrollEnabled={!autoHeight}
      style={[{ height, backgroundColor: "transparent" }, style]}
    />
  );
});
