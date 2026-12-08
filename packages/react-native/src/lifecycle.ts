import { useEffect, useRef } from "react";
import { AppState, Linking, type AppStateStatus } from "react-native";
import type { EventQueue, HandleLinkOptions, HandledLink, TringifyShopClient } from "@tringify/mobile-sdk";

/** Flushes the queue whenever the app leaves the foreground. Returns the unsubscribe function. */
export function flushOnBackground(queue: EventQueue): () => void {
  let last: AppStateStatus = AppState.currentState;
  const subscription = AppState.addEventListener("change", (next) => {
    if (last === "active" && next !== "active") void queue.flush();
    if (next === "active") queue.start();
    else queue.stop();
    last = next;
  });
  return () => subscription.remove();
}

/** Hook form of `flushOnBackground`. */
export function useFlushOnBackground(queue: EventQueue | null | undefined): void {
  useEffect(() => (queue ? flushOnBackground(queue) : undefined), [queue]);
}

export interface LinkListenerOptions extends HandleLinkOptions {
  /** Told about every link the app was opened with, after it was handled. */
  onLink?: (handled: HandledLink) => void;
  onError?: (error: unknown) => void;
}

/**
 * Handles the link that launched the app and every link that opens it later
 * (Universal Links, App Links and custom schemes): each is parsed and sent as
 * `landing_url` (see `TringifyShopClient.handleOpenURL`). Returns the
 * unsubscribe function.
 */
export function listenForLinks(client: TringifyShopClient, options: LinkListenerOptions = {}): () => void {
  const { onLink, onError, ...linkOptions } = options;
  const handle = (url: string | null) => {
    if (!url) return;
    client.handleOpenURL(url, linkOptions).then(
      (handled) => handled && onLink?.(handled),
      (error) => onError?.(error),
    );
  };
  Linking.getInitialURL().then(handle, (error) => onError?.(error));
  const subscription = Linking.addEventListener("url", ({ url }) => handle(url));
  return () => subscription.remove();
}

/** Hook form of `listenForLinks`. Options are read when a link arrives. */
export function useLinkListener(client: TringifyShopClient | null | undefined, options: LinkListenerOptions = {}): void {
  const ref = useRef(options);
  ref.current = options;
  useEffect(() => {
    if (!client) return undefined;
    return listenForLinks(client, {
      ...ref.current,
      onLink: (handled) => ref.current.onLink?.(handled),
      onError: (error) => ref.current.onError?.(error),
    });
  }, [client]);
}
