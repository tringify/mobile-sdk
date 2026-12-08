# Tringify Mobile SDK

Build a native shopping app on a Tringify store with the
[Shopper API](https://developers.tringify.com/docs/shopper-api) (version `2026-11`):

- shopper sessions that run as a `mobile_app`, with the app's details on every event,
- consent from App Tracking Transparency and the Android advertising ID,
- deep links: the UTM tags and click IDs of the link that opened the app go to the store,
- browsing events, each returned with the `event_id` the store recorded,
- cart, wishlist and customer accounts,
- the hand-off to hosted checkout (`checkout_url`), opened in an in-app browser,
- app surfaces (an installed app's customiser or product add-on) in a WebView.

| Folder | What it is |
| --- | --- |
| `packages/core` | `@tringify/mobile-sdk`: the TypeScript client. No dependencies; any runtime with `fetch`. |
| `packages/react-native` | `@tringify/mobile-sdk-react-native`: AsyncStorage sessions, AppState flushing, deep link listening, `SurfaceWebView`. |
| `ios` | `TringifyMobile`, a Swift package for a native iOS app. |
| `android` | `com.tringify.mobile`, a Kotlin library for a native Android app. |
| `examples/node-smoke.mjs` | Runs a session, events, cart and checkout against a test store from Node. |

The packages are not published to a registry yet. Add them from this
repository (a git dependency, a Swift package URL, or the Android module).

## Before you start

Create a headless storefront key in Store Admin (the storefront key starts
with `tfpk_`). Every call sends it as `Tringify-Shop-Key`; the SDK also keeps
the shopper session token and sends it as `Tringify-Shop-Session`.

## React Native

Until the packages are on npm, build them from a clone and install them by path:

```sh
git clone https://github.com/tringify/mobile-sdk && (cd mobile-sdk && npm install && npm run build)
npm install ./mobile-sdk/packages/core ./mobile-sdk/packages/react-native
npm install @react-native-async-storage/async-storage react-native-webview   # both optional
```

```ts
import AsyncStorage from "@react-native-async-storage/async-storage";
import DeviceInfo from "react-native-device-info"; // or expo-application, or your own module
import {
  TringifyShopClient, EventQueue, asyncStorageAdapter, collectAppContext,
  consentFromATT, flushOnBackground, listenForLinks,
} from "@tringify/mobile-sdk-react-native";

const app = await collectAppContext({
  appId: DeviceInfo.getBundleId,
  appVersion: DeviceInfo.getVersion,
  appBuild: DeviceInfo.getBuildNumber,
  deviceModel: DeviceInfo.getModel,
});

const client = new TringifyShopClient({
  storeDomain: "shop.example.com",
  shopKey: "tfpk_…",
  storage: asyncStorageAdapter(AsyncStorage),
  sessionDefaults: { country: "IN", surface: "mobile_app", app },
});

// Links that open the app (Universal Links, App Links, custom schemes).
listenForLinks(client, { onLink: ({ link }) => navigateTo(link.path) });

// A session, with consent (see "Consent" below).
const { consent } = consentFromATT(attStatus, { analytics: true, personalization: true, advertisingId: idfa });
await client.ensureSession({ consent });

// Events.
const events = new EventQueue(client);
flushOnBackground(events);
const { event_id } = await events.trackProductView({ productId: 123, url: "https://shop.example.com/products/blue-mug" });

// Cart and checkout.
await client.addToCart([{ product_id: 123, variant_id: 456, quantity: 1 }]);
const { checkout_session } = await client.checkoutCart();
openInAppBrowser(checkout_session.checkout_url!); // e.g. react-native-inappbrowser, expo-web-browser
```

Hooks: `useFlushOnBackground(queue)` and `useLinkListener(client, options)`.

### App surfaces

```tsx
import { SurfaceWebView } from "@tringify/mobile-sdk-react-native/surface-webview";

<SurfaceWebView
  client={client}
  launch={{ app_id: "…", surface_key: "customiser", product_id: 123 }}
  onCartChanged={({ cart }) => setCart(cart)}
  onCheckoutURL={(url) => openInAppBrowser(url)}
/>
```

The component creates the launch (`POST /surface-launches`), loads the surface
host and listens for its messages. Lines the app adds come back as signed line
artifacts: `cart.add_lines` puts them in the cart (`line_artifact` on
`POST /cart/items`), `checkout.buy_now` opens a checkout session of just those
lines. It grows to the height the app reports. Use the ref's
`send({ __tf: "surface-host:context", context: { variant_id } })` when the
shopper picks another variant.

Without React Native, `parseSurfaceMessage(data)` reads any message the host
posts and `applyLineArtifacts(client, message)` acts on it.

## iOS

Add `https://github.com/tringify/mobile-sdk` as a Swift package and pick
`TringifyMobile` (the package is in `ios/`).

```swift
import TringifyMobile

let client = TringifyClient(storeDomain: "shop.example.com", shopKey: "tfpk_…") // token in the Keychain
let consent = await TrackingConsent.request(analytics: true, personalization: true) // ATT prompt, IDFA only if authorized
let app = AppContext(appID: Bundle.main.bundleIdentifier!,
                     appVersion: Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String,
                     osVersion: UIDevice.current.systemVersion)
try await client.createSession(SessionInput(country: "IN", consent: consent, app: app))

// A Universal Link or custom-scheme link that opened the app:
try await client.handleOpenURL(url, session: SessionInput(country: "IN", consent: consent, app: app))

let event = try await client.trackProductView(productID: 123)
try await client.addToCart([CartItemInput(productID: 123, variantID: 456)])
let checkout = try await client.checkout()
present(SFSafariViewController(url: URL(string: checkout.checkoutURL!)!), animated: true)
```

App surfaces: install `SurfaceMessageHandler` in the `WKWebViewConfiguration`
(it answers `window.webkit.messageHandlers.tringifySurface`), set
`handler.webView`, then load `try await client.createSurfaceLaunch(…)`.

Add `NSUserTrackingUsageDescription` to `Info.plist` before asking for tracking.

## Android

Include the `android/tringify-mobile` module (minimum SDK 26). Calls are
blocking: run them on a background thread.

```kotlin
val client = TringifyClient("shop.example.com", "tfpk_…", SharedPreferencesSessionStore(context))
val consent = TrackingConsent.read(context, analytics = true, personalization = true) // ID only without limit ad tracking
val app = AppContext(appId = context.packageName, appVersion = BuildConfig.VERSION_NAME)
client.createSession(SessionInput(country = "IN", consent = consent, app = app))

// An App Link or custom-scheme link that opened the app:
intent.data?.let { uri -> DeepLink.parse(uri, client.storeDomain)?.let { client.handleOpenUrl(it, SessionInput(country = "IN", consent = consent, app = app)) } }

val event = client.trackProductView(123)
client.addToCart(listOf(CartItemInput(123, 456)))
client.checkoutUrl()?.let { url -> CustomTabsIntent.Builder().build().launchUrl(context, Uri.parse(url)) }
```

App surfaces: `SurfaceBridge(client, listener).attach(webView)` adds the
`TringifySurface` JavaScript interface the surface host posts to; load the URL
from `client.createSurfaceLaunch(…)`.

## Universal Links and App Links

The store's domains serve the two files the platforms check:
`/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json`.
Fill them in Store Admin under **Settings › Storefronts › Mobile app links**,
or with the Store API:

```http
PUT /storefronts/{id}/app-links
{
  "ios": [{ "team_id": "ABCDE12345", "bundle_id": "com.example.shop", "paths": ["/products/*", "/collections/*"] }],
  "android": [{ "package_name": "com.example.shop", "sha256_cert_fingerprints": ["AB:CD:…"] }]
}
```

- **iOS:** the Team ID, the bundle ID and the paths the app opens (`*` is a
  wildcard; a leading `!` leaves a path out; none means every path). Add
  `applinks:shop.example.com` to the app's Associated Domains.
- **Android:** the package name and the SHA-256 fingerprints of the signing
  certificates (with Play App Signing, the one Play Console shows). The paths
  are the app's own: declare them in an `autoVerify` intent filter.

Checkout, payment returns and the API are never handed to the app, so a
`checkout_url` opened in an in-app browser stays there.

A custom-scheme link (`myapp://products/blue-mug?utm_source=…`) works too:
`toStoreURL` turns it into `https://shop.example.com/products/blue-mug?utm_source=…`,
which is what the SDK sends as `landing_url`. Pass `mapPath` when your app's
routes differ from the store's.

### What the store reads from a link

The store reads the UTM tags and click IDs from `landing_url` itself when the
session starts. `parseDeepLink` gives the app the same values (`link.params.utm`,
`link.params.clickIds`, `link.params.campaignMetadata`); `CLICK_ID_PARAMETERS`
lists every click ID the store records (`gclid`, `gbraid`, `wbraid`, `fbclid`,
`ttclid`, `msclkid`, `sccid` and more).

A new session starts a new guest cart (a signed-in customer's cart follows the
customer). So `handleOpenURL` starts a session for a link only when there is
none, and otherwise sends the link with the next session. Pass
`startSession: "always"` or `"if-attributed"` to start one anyway.

## Consent

The session's consent decides what the store does with its events: analytics,
advertising (`advertising`, `advertising_data`, `personalized_advertising`) and
`personalization`. Purposes you do not list are refused.

| Platform | Helper | Advertising purposes and advertising ID |
| --- | --- | --- |
| iOS | `consentFromATT(status, choices)` / `TrackingConsent` | only when ATT is `authorized` |
| Android | `consentFromAndroidAdId({ limitAdTracking, advertisingId }, choices)` / `TrackingConsent.read` | only when ad tracking is not limited |

Analytics and personalisation come from your own consent screen (`choices`).
Where the store requires a consent banner (`consent.banner_required` on the
session), ask before sending anything but the essentials. When the shopper
changes their mind, send `client.updateConsent(consent)`: withdrawing
advertising removes the advertising ID from the session. The all-zero ID is
never kept.

## Events and deduplication

`POST /events` accepts browsing events: `page_view`, `product_viewed`,
`search`, `rec_impression`, `rec_click`, `newsletter_signup` and
`contact_submitted`. Cart, checkout and purchase events come from the store's
own commands, so they cannot be faked. The store sends each event to the ad
platforms the merchant connected, with the app's details.

Each accepted event returns its `event_id`. If the app also reports the same
action through the Meta SDK, Firebase or another analytics SDK, send that
event with the same ID (as its event ID parameter), so the platform can match
the two and count the action once:

```ts
const { event_id } = await events.trackProductView({ productId: 123 });
analytics().logEvent("view_item", { items: [{ item_id: "123" }], event_id });
```

`EventQueue` sends up to 20 events per call, when ten wait, every five seconds
and on `flush()` (call it when the app goes to the background;
`flushOnBackground` does). Events wait while there is no session, and a batch
with no answer is sent again.

## Errors

Refusals come back as `{"error": {"code", "message", "field", "params"}}` and
are thrown as `TringifyShopError` (`TringifyError` in Swift,
`TringifyException` in Kotlin) with the same fields. `SHOP_API_SESSION_REQUIRED`
means the session ended: the SDK forgets it, and the next `ensureSession`
starts a new one.

## Smoke test

```sh
npm install && npm run build
STORE_DOMAIN=test-store.example.com SHOP_KEY=tfpk_… node examples/node-smoke.mjs
```

It creates a real cart and checkout session: run it against a test store.

## Development

```sh
npm install
npm run check                                   # builds core, type-checks React Native
(cd android && ./gradlew :tringify-mobile:assembleRelease)
(cd ios && swift build)                         # macOS with Xcode
```

## License

MIT
