import { Platform } from "react-native";
import type { AppContext } from "@tringify/mobile-sdk";

type Value = string | null | undefined;
type Source = Value | (() => Value | Promise<Value>);

export interface AppInfoSources {
  /** The bundle ID or application ID. Required. */
  appId: Source;
  appVersion?: Source;
  appBuild?: Source;
  deviceModel?: Source;
  /** Read only when advertising is allowed (see consentFromATT / consentFromAndroidAdId). */
  advertisingId?: Source;
  /** Defaults to the JavaScript runtime's locale. */
  locale?: Source;
  /** Defaults to the JavaScript runtime's time zone. */
  timezone?: Source;
  /** Defaults to Platform.OS. */
  platform?: "ios" | "android";
  /** Defaults to Platform.Version. */
  osVersion?: Source;
}

async function read(source: Source): Promise<string | undefined> {
  const value = typeof source === "function" ? await source() : source;
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed ? trimmed.slice(0, 100) : undefined;
}

function runtimeLocale(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale;
  } catch {
    return undefined;
  }
}

function runtimeTimezone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

/**
 * The `app` of a `mobile_app` session. Every value comes from a function you
 * pass (react-native-device-info, expo-application, your own native module),
 * so the SDK depends on no device library:
 *
 *   const app = await collectAppContext({
 *     appId: DeviceInfo.getBundleId,
 *     appVersion: DeviceInfo.getVersion,
 *     appBuild: DeviceInfo.getBuildNumber,
 *     deviceModel: DeviceInfo.getModel,
 *   });
 */
export async function collectAppContext(sources: AppInfoSources): Promise<AppContext> {
  const platform = sources.platform ?? (Platform.OS === "android" ? "android" : "ios");
  const appId = await read(sources.appId);
  if (!appId) throw new Error("collectAppContext: appId is required");
  const context: AppContext = { platform, app_id: appId };
  const fields: Array<[keyof AppContext, Source | undefined]> = [
    ["app_version", sources.appVersion],
    ["app_build", sources.appBuild],
    ["os_version", sources.osVersion ?? String(Platform.Version)],
    ["device_model", sources.deviceModel],
    ["locale", sources.locale ?? runtimeLocale],
    ["timezone", sources.timezone ?? runtimeTimezone],
    ["advertising_id", sources.advertisingId],
  ];
  for (const [key, source] of fields) {
    if (source === undefined) continue;
    const value = await read(source);
    if (value) (context as unknown as Record<string, string>)[key] = value;
  }
  return context;
}
