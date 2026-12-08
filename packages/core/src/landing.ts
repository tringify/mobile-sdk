// Deep links and landing attribution.
//
// The store reads UTM tags and click IDs from `landing_url` itself when a
// session starts, so the app only has to send the link it was opened with,
// as an https URL on the store. These helpers parse Universal Links, App
// Links and custom-scheme links, give the app the same UTM tags and click IDs
// the store records, and turn a custom-scheme link into the store URL to send.

export type ParameterClass = "attribution_id" | "campaign_metadata";

export interface LandingParameter {
  /** The name the store records. */
  key: string;
  provider: string;
  class: ParameterClass;
  /** Other spellings accepted in a link; recorded under `key`. */
  aliases: readonly string[];
}

function clickID(key: string, provider: string, ...aliases: string[]): LandingParameter {
  return { key, provider, class: "attribution_id", aliases };
}

function campaign(key: string, provider: string, ...aliases: string[]): LandingParameter {
  return { key, provider, class: "campaign_metadata", aliases };
}

/** Click IDs and campaign parameters the store records from a landing URL, in the store's order. */
export const LANDING_PARAMETERS: readonly LandingParameter[] = Object.freeze([
  clickID("gclid", "google_ads"),
  clickID("dclid", "google_campaign_manager"),
  clickID("wbraid", "google_ads"),
  clickID("gbraid", "google_ads"),
  clickID("srsltid", "google_merchant_center"),
  clickID("msclkid", "microsoft_ads"),
  clickID("fbclid", "meta"),
  clickID("ttclid", "tiktok"),
  clickID("sccid", "snapchat", "ScCid"),
  clickID("li_fat_id", "linkedin"),
  clickID("twclid", "x"),
  clickID("epik", "pinterest"),
  clickID("rdt_cid", "reddit"),
  clickID("yclid", "yandex_direct"),
  clickID("nclid", "naver_ads"),
  clickID("ef_id", "adobe_advertising"),
  clickID("tblci", "taboola"),
  clickID("ob_click_id", "outbrain", "OutbrainClickId"),
  clickID("irclickid", "impact"),
  clickID("awc", "awin"),
  clickID("clickref", "partnerize"),
  clickID("tduid", "tradedoubler"),
  campaign("gad_source", "google_ads", "gad"),
  campaign("gad_campaignid", "google_ads"),
]);

/** The click ID parameters only. */
export const CLICK_ID_PARAMETERS: readonly LandingParameter[] = Object.freeze(
  LANDING_PARAMETERS.filter((p) => p.class === "attribution_id"),
);

export const UTM_PARAMETERS = Object.freeze([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_id",
  "utm_term",
  "utm_content",
  "utm_source_platform",
  "utm_creative_format",
  "utm_marketing_tactic",
] as const);

export type UTMParameter = (typeof UTM_PARAMETERS)[number];

/** The longest value the store keeps for one parameter. */
export const LANDING_VALUE_MAX = 512;

export interface LandingParams {
  /** UTM tags by name. `utm_source` and `utm_medium` are lower-cased, as the store records them. */
  utm: Partial<Record<UTMParameter, string>>;
  /** Click IDs by the name the store records (`gclid`, `fbclid`, `sccid`…). */
  clickIds: Record<string, string>;
  /** Aggregate campaign context (`gad_source`, `gad_campaignid`). */
  campaignMetadata: Record<string, string>;
}

export interface ParsedURL {
  scheme: string;
  host: string;
  path: string;
  query: string;
  fragment: string;
}

const URL_RE = /^([A-Za-z][A-Za-z0-9+.-]*):(?:\/\/([^/?#]*))?([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/;

/** Splits a URL of any scheme. Works without a `URL` implementation. */
export function splitURL(raw: string): ParsedURL | null {
  const match = URL_RE.exec(raw.trim());
  if (!match) return null;
  let host = match[2] ?? "";
  const at = host.lastIndexOf("@");
  if (at >= 0) host = host.slice(at + 1);
  return {
    scheme: match[1]!.toLowerCase(),
    host: host.toLowerCase(),
    path: match[3] ?? "",
    query: match[4] ?? "",
    fragment: match[5] ?? "",
  };
}

function decode(part: string): string {
  const spaced = part.replace(/\+/g, " ");
  try {
    return decodeURIComponent(spaced);
  } catch {
    return spaced;
  }
}

/** Reads a query string into its values, first value first. */
export function parseQuery(query: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const pair of query.replace(/^\?/, "").split(/[&;]/)) {
    if (!pair) continue;
    const eq = pair.indexOf("=");
    const key = decode(eq >= 0 ? pair.slice(0, eq) : pair);
    const value = eq >= 0 ? decode(pair.slice(eq + 1)) : "";
    (out[key] ??= []).push(value);
  }
  return out;
}

/** The UTM tags, click IDs and campaign parameters in a URL, read as the store reads them. */
export function parseLandingParams(url: string): LandingParams {
  const parsed = splitURL(url);
  const query = parseQuery(parsed ? parsed.query : url.includes("?") ? url.slice(url.indexOf("?") + 1) : "");
  const get = (key: string): string => {
    const value = (query[key]?.[0] ?? "").trim();
    return value.length > LANDING_VALUE_MAX ? value.slice(0, LANDING_VALUE_MAX) : value;
  };
  const out: LandingParams = { utm: {}, clickIds: {}, campaignMetadata: {} };
  for (const key of UTM_PARAMETERS) {
    let value = get(key);
    if (key === "utm_source" || key === "utm_medium") value = value.toLowerCase();
    if (value) out.utm[key] = value;
  }
  for (const parameter of LANDING_PARAMETERS) {
    let value = get(parameter.key);
    for (const alias of parameter.aliases) {
      if (value) break;
      value = get(alias);
    }
    if (!value) continue;
    if (parameter.class === "attribution_id") out.clickIds[parameter.key] = value;
    else out.campaignMetadata[parameter.key] = value;
  }
  return out;
}

export function hasLandingParams(params: LandingParams): boolean {
  return Object.keys(params.utm).length > 0 || Object.keys(params.clickIds).length > 0 || Object.keys(params.campaignMetadata).length > 0;
}

export interface DeepLinkOptions {
  /** The store's domain, such as `shop.example.com`. Custom-scheme links become URLs on it. */
  storeDomain: string;
  /**
   * Maps a custom-scheme link's path to the store page it stands for, when
   * the app's routes differ from the store's (`/p/123` to `/products/blue-mug`).
   * Defaults to the same path.
   */
  mapPath?: (path: string) => string;
}

export interface DeepLink {
  /** The link as the app received it. */
  url: string;
  scheme: string;
  /** True for a custom-scheme link (`myapp://…`), false for an https link. */
  isCustomScheme: boolean;
  /** The https URL on the store to send as `landing_url`. */
  landingUrl: string;
  /** The page path, such as `/products/blue-mug`. */
  path: string;
  /** Every query parameter, first value. */
  query: Record<string, string>;
  params: LandingParams;
  /** The link carries UTM tags, click IDs or campaign parameters. */
  hasAttribution: boolean;
}

function normalizeDomain(domain: string): string {
  return domain.trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "").toLowerCase();
}

/**
 * The https store URL for a link: an https link as it is (an http link
 * upgraded), a custom-scheme link as the same path on the store's domain
 * (`myapp://products/blue-mug?utm_source=x` is
 * `https://<store>/products/blue-mug?utm_source=x`). The fragment is dropped.
 */
export function toStoreURL(url: string, options: DeepLinkOptions | string): string | null {
  const opts = typeof options === "string" ? { storeDomain: options } : options;
  const parsed = splitURL(url);
  if (!parsed) return null;
  const query = parsed.query ? `?${parsed.query}` : "";
  if (parsed.scheme === "http" || parsed.scheme === "https") {
    if (!parsed.host) return null;
    return `https://${parsed.host}${parsed.path || "/"}${query}`;
  }
  const domain = normalizeDomain(opts.storeDomain);
  if (!domain) return null;
  // myapp://products/x: the "host" is the first path segment.
  let path = parsed.host ? `/${parsed.host}${parsed.path}` : parsed.path;
  if (!path.startsWith("/")) path = `/${path}`;
  path = path.replace(/\/{2,}/g, "/");
  if (opts.mapPath) {
    path = opts.mapPath(path);
    if (!path.startsWith("/")) path = `/${path}`;
  }
  return `https://${domain}${path}${query}`;
}

/** Parses a link the app was opened with. Null when it is not a URL. */
export function parseDeepLink(url: string, options: DeepLinkOptions | string): DeepLink | null {
  const opts = typeof options === "string" ? { storeDomain: options } : options;
  const parsed = splitURL(url);
  const landingUrl = parsed ? toStoreURL(url, opts) : null;
  if (!parsed || !landingUrl) return null;
  const landing = splitURL(landingUrl)!;
  const query: Record<string, string> = {};
  for (const [key, values] of Object.entries(parseQuery(parsed.query))) query[key] = values[0] ?? "";
  const params = parseLandingParams(landingUrl);
  return {
    url,
    scheme: parsed.scheme,
    isCustomScheme: parsed.scheme !== "http" && parsed.scheme !== "https",
    landingUrl,
    path: landing.path || "/",
    query,
    params,
    hasAttribution: hasLandingParams(params),
  };
}
