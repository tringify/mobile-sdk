import type { ConsentInput, ConsentPurpose } from "./types.js";

export const CONSENT_PURPOSES: readonly ConsentPurpose[] = Object.freeze([
  "analytics",
  "advertising",
  "advertising_data",
  "personalized_advertising",
  "personalization",
]);

/** The purposes the platform's ad tracking permission stands for. */
export const ADVERTISING_PURPOSES: readonly ConsentPurpose[] = Object.freeze([
  "advertising",
  "advertising_data",
  "personalized_advertising",
]);

const ZERO_ADVERTISING_ID = "00000000-0000-0000-0000-000000000000";
const ADVERTISING_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A usable advertising ID, lower-cased; null for a missing, malformed or all-zero ID. */
export function normalizeAdvertisingId(raw: string | null | undefined): string | null {
  const id = (raw ?? "").trim().toLowerCase();
  if (!id || id === ZERO_ADVERTISING_ID || !ADVERTISING_ID_RE.test(id)) return null;
  return id;
}

export type TrackingAuthorizationStatus = "authorized" | "denied" | "restricted" | "notDetermined";

export interface ConsentChoices {
  /** The shopper allows analytics (your own consent screen). Default false. */
  analytics?: boolean;
  /** The shopper allows personalisation (your own consent screen). Default false. */
  personalization?: boolean;
  /**
   * The shopper allows advertising in your own consent screen, where you ask
   * for it. Default true: the platform permission decides alone.
   */
  advertising?: boolean;
  /** The IDFA or Android advertising ID, if you read it. */
  advertisingId?: string | null;
}

export interface ConsentMapping {
  /** The body for `POST /sessions` (`consent`) or `PUT /sessions/{id}/consent`. */
  consent: ConsentInput;
  /** Whether the body carries the advertising ID. */
  sendAdvertisingId: boolean;
  /** Whether the advertising purposes are allowed. */
  advertising: boolean;
}

function mapping(advertising: boolean, choices: ConsentChoices): ConsentMapping {
  const purposes: ConsentPurpose[] = [];
  if (choices.analytics) purposes.push("analytics");
  if (advertising) purposes.push(...ADVERTISING_PURPOSES);
  if (choices.personalization) purposes.push("personalization");
  const consent: ConsentInput = { given: purposes.length > 0, purposes };
  const id = advertising ? normalizeAdvertisingId(choices.advertisingId) : null;
  if (id) consent.advertising_id = id;
  else consent.advertising_id = "";
  return { consent, sendAdvertisingId: id !== null, advertising };
}

/**
 * Consent from App Tracking Transparency on iOS: the advertising purposes and
 * the IDFA only when the shopper authorized tracking. Analytics and
 * personalisation come from your own consent screen.
 */
export function consentFromATT(status: TrackingAuthorizationStatus, choices: ConsentChoices = {}): ConsentMapping {
  return mapping(status === "authorized" && choices.advertising !== false, choices);
}

/**
 * Consent from the Android advertising ID: the advertising purposes and the
 * ID only when the shopper has not limited ad tracking (or deleted the ID).
 * Analytics and personalisation come from your own consent screen.
 */
export function consentFromAndroidAdId(
  info: { limitAdTracking: boolean; advertisingId?: string | null },
  choices: ConsentChoices = {},
): ConsentMapping {
  const allowed = !info.limitAdTracking && choices.advertising !== false;
  return mapping(allowed, { ...choices, advertisingId: info.advertisingId ?? choices.advertisingId });
}
