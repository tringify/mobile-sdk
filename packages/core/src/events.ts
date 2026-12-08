import { MAX_EVENTS_PER_REQUEST, type TringifyShopClient } from "./client.js";
import { SESSION_REQUIRED, TringifyShopError } from "./errors.js";
import type { AcceptedEvent, EventInput, EventType } from "./types.js";

export interface EventQueueOptions {
  /** Send when this many events wait (at most 20). Default 10. */
  batchSize?: number;
  /** Send waiting events this often, in milliseconds. Default 5000; 0 turns the timer off. */
  flushIntervalMs?: number;
  /** The most events kept waiting; the oldest are dropped past it. Default 200. */
  maxQueue?: number;
  /** Times a batch is sent again after no answer, a rate limit or a server failure. Default 3. */
  maxRetries?: number;
  /** Told about every batch that failed for good. */
  onError?: (error: TringifyShopError, events: EventInput[]) => void;
}

interface Pending {
  input: EventInput;
  attempts: number;
  resolve: (event: AcceptedEvent) => void;
  reject: (error: unknown) => void;
}

export interface PageViewInput {
  url: string;
  /** `home`, `product`, `collection`, `search`, `page`… Default `page`. */
  pageType?: string;
  slug?: string;
  resourceId?: string;
}

/**
 * Batches browsing events and sends them with `POST /events`: when
 * `batchSize` wait, on a timer, and when `flush()` is called (call it when
 * the app goes to the background). Each `track…` call resolves with the
 * stored event, whose `event_id` is the ID to give other SDKs (Meta,
 * Firebase) for deduplication.
 *
 * A batch the store refuses (an unknown product, a malformed payload) fails
 * every event in it. Events wait while there is no session.
 */
export class EventQueue {
  private readonly client: TringifyShopClient;
  private readonly batchSize: number;
  private readonly flushIntervalMs: number;
  private readonly maxQueue: number;
  private readonly maxRetries: number;
  private readonly onError?: EventQueueOptions["onError"];
  private queue: Pending[] = [];
  private timer?: ReturnType<typeof setInterval>;
  private flushing?: Promise<void>;

  constructor(client: TringifyShopClient, options: EventQueueOptions = {}) {
    this.client = client;
    this.batchSize = Math.max(1, Math.min(MAX_EVENTS_PER_REQUEST, options.batchSize ?? 10));
    this.flushIntervalMs = options.flushIntervalMs ?? 5000;
    this.maxQueue = Math.max(this.batchSize, options.maxQueue ?? 200);
    this.maxRetries = options.maxRetries ?? 3;
    this.onError = options.onError;
    this.start();
  }

  get size(): number {
    return this.queue.length;
  }

  /** Starts the flush timer (the constructor does). */
  start(): void {
    if (this.timer || this.flushIntervalMs <= 0) return;
    this.timer = setInterval(() => void this.flush(), this.flushIntervalMs);
    (this.timer as { unref?: () => void }).unref?.();
  }

  /** Stops the flush timer. Waiting events stay until `flush()`. */
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Queues any accepted event type. */
  track(type: EventType, payload: Record<string, unknown> = {}, url?: string): Promise<AcceptedEvent> {
    return new Promise<AcceptedEvent>((resolve, reject) => {
      this.queue.push({ input: { type, url, payload }, attempts: 0, resolve, reject });
      while (this.queue.length > this.maxQueue) {
        this.queue.shift()!.reject(new TringifyShopError(0, "EVENT_DROPPED", "The event queue was full."));
      }
      if (this.queue.length >= this.batchSize) void this.flush();
    });
  }

  trackPageView(input: PageViewInput): Promise<AcceptedEvent> {
    const payload: Record<string, unknown> = { page_type: input.pageType ?? "page" };
    if (input.slug) payload.slug = input.slug;
    if (input.resourceId) payload.resource_id = input.resourceId;
    return this.track("page_view", payload, input.url);
  }

  /** `product_viewed`: the store fills in title, price and SKU from its catalog. */
  trackProductView(input: { productId: number; variantId?: number; url?: string }): Promise<AcceptedEvent> {
    const payload: Record<string, unknown> = { product_id: input.productId };
    if (input.variantId) payload.variant_id = input.variantId;
    return this.track("product_viewed", payload, input.url);
  }

  trackSearch(input: { query: string; resultsTotal?: number; url?: string }): Promise<AcceptedEvent> {
    const payload: Record<string, unknown> = { query: input.query };
    if (input.resultsTotal !== undefined) payload.results_total = input.resultsTotal;
    return this.track("search", payload, input.url);
  }

  /** A collection page: a `page_view` with page type `collection`. */
  trackCollectionView(input: { handle: string; url?: string; resourceId?: string }): Promise<AcceptedEvent> {
    return this.trackPageView({
      url: input.url ?? `https://${this.client.storeDomain}/collections/${encodeURIComponent(input.handle)}`,
      pageType: "collection",
      slug: input.handle,
      resourceId: input.resourceId,
    });
  }

  /** Sends every waiting event now. */
  flush(): Promise<void> {
    this.flushing ??= this.drain().finally(() => {
      this.flushing = undefined;
    });
    return this.flushing;
  }

  private async drain(): Promise<void> {
    while (this.queue.length > 0) {
      if (!(await this.client.hasSession())) return;
      const batch = this.queue.slice(0, MAX_EVENTS_PER_REQUEST);
      try {
        const response = await this.client.sendEvents(batch.map((p) => p.input));
        this.queue.splice(0, batch.length);
        batch.forEach((pending, i) => {
          const accepted = response.events?.[i];
          if (accepted?.event_id) pending.resolve(accepted);
          else pending.reject(new TringifyShopError(0, "EVENT_NOT_ACCEPTED", "The store did not return the event."));
        });
      } catch (raw) {
        const error = raw instanceof TringifyShopError ? raw : new TringifyShopError(0, "NETWORK_ERROR", String(raw));
        // The session ended: the events wait for the next one.
        if (error.code === SESSION_REQUIRED) return;
        const retry = error.retryable && batch.every((p) => p.attempts < this.maxRetries);
        if (retry) {
          batch.forEach((p) => p.attempts++);
          return; // try again on the next flush
        }
        this.queue.splice(0, batch.length);
        batch.forEach((p) => p.reject(error));
        this.onError?.(error, batch.map((p) => p.input));
        if (error.retryable) return;
      }
    }
  }
}
