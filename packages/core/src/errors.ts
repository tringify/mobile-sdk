import type { ErrorBody } from "./types.js";

/** A refusal or failure from the Shopper API. */
export class TringifyShopError extends Error {
  /** HTTP status; 0 when the request never got an answer. */
  readonly status: number;
  /** The API's error code, such as `SHOP_API_SESSION_REQUIRED`. */
  readonly code: string;
  readonly field?: string;
  readonly params?: Record<string, unknown>;
  readonly body?: unknown;

  constructor(status: number, code: string, message: string, extra: { field?: string; params?: Record<string, unknown>; body?: unknown } = {}) {
    super(message);
    this.name = "TringifyShopError";
    this.status = status;
    this.code = code;
    this.field = extra.field;
    this.params = extra.params;
    this.body = extra.body;
  }

  /** Worth sending again later: no answer, rate limited, or a server failure. */
  get retryable(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }

  static fromResponse(status: number, body: unknown): TringifyShopError {
    const error = (body as ErrorBody | undefined)?.error;
    if (error && typeof error.code === "string") {
      return new TringifyShopError(status, error.code, error.message || error.code, { field: error.field, params: error.params, body });
    }
    return new TringifyShopError(status, `HTTP_${status}`, `The Shopper API answered ${status}.`, { body });
  }
}

export const SESSION_REQUIRED = "SHOP_API_SESSION_REQUIRED";
