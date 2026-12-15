# Tringify Mobile SDK

Build a native shopping app on a Tringify store with the
[Shopper API](https://developers.tringify.com/docs/shopper-api) (version `2026-11`):

- shopper sessions that run as a `mobile_app`, with the app's details on every event,
- consent from App Tracking Transparency and the Android advertising ID,
- deep links: the UTM tags and click IDs of the link that opened the app go to the store,
- browsing events, each returned with the `event_id` the store recorded,
- cart, wishlist and customer accounts,
- the hand-off to hosted checkout (`checkout_url`), in a native sheet (Checkout Kit) or an in-app browser,
- app surfaces (an installed app's customiser or product add-on) in a WebView.

| Folder | What it is |
| --- | --- |
| `packages/core` | `@tringify/mobile-sdk`: the TypeScript client. No dependencies; any runtime with `fetch`. |
| `packages/react-native` | `@tringify/mobile-sdk-react-native`: AsyncStorage sessions, AppState flushing, deep link listening, `SurfaceWebView`. |
| `ios` | `TringifyMobile`, a Swift package for a native iOS app. |
| `android` | `com.tringify.mobile`, a Kotlin library for a native Android app. |
| `packages/checkout-kit-react-native` | `@tringify/checkout-kit-react-native`: Checkout Kit for React Native (native modules for iOS and Android). |
| `ios` (`TringifyCheckoutKit`), `android/tringify-checkout-kit` | Checkout Kit: hosted checkout in a native sheet. See [Checkout Kit](#checkout-kit). |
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

## Store links and pages

Every link the shopper API returns (a product's `url`, a menu item, a filter value, a pagination or sort link, a blog post, a custom content entry) is a path on the store's permalinks, such as `/collection/bags?filter.attribute%3Acolour=pink`. A store can rename its addresses at any time, so never match paths in the app. Route a link with `getRoute`:

```ts
import { parseStoreLink } from "@tringify/mobile-sdk-react-native";

async function open(url: string) {
  const { path, query } = parseStoreLink(url);
  const { route } = await client.getRoute(path);
  switch (route.type) {
    case "product": return navigate("Product", { handle: route.handle });
    case "collection": return navigate("Listing", { kind: "collections", handle: route.handle, query });
    case "metaobject": return navigate("Entry", { type: route.content_type, handle: route.handle });
    case "redirect": return open(route.redirect!.path);
    // shop, category, brand, vendor, the *_list pages, page, policy,
    // blog_list, blog, blog_category, metaobject_list, search, cart, ...
  }
}
```

`parseStoreLink` keeps a link's query (repeated filter values come back as arrays), so a filter, sort or page link opens the listing with that exact query: `client.getListing("collections", handle, query)`.

| Method | Reads |
| --- | --- |
| `getMenu(handle)` | A menu tree, each item with `title`, `url` and `children` |
| `getProducts(query)` | The shop page: products with `filters`, `sort` and `pagination` |
| `getList(kind)` | Collections, categories, brands or vendors |
| `getListing(kind, handle, query)` | One of them with its products, `filters`, `sort` and `pagination` |
| `search(q, query)`, `searchSuggest(q)` | Search results with filters, and suggestions as the shopper types |
| `getProductRecommendations(handle)`, `getProductReviews(handle)` | Products to show next, and reviews |
| `getPages()`, `getPage(slug)`, `getPolicies()` | Pages and policies |
| `getBlog()`, `getBlogPosts(query)`, `getBlogPost(slug)`, `getBlogCategories()` | The blog; filter posts with `category`, `tag`, `author` or `month` |
| `getContentList(type)`, `getContentEntry(type, handle)` | The store's own content types, each entry with its `fields` |

## Help, back in stock and partner scripts

```ts
await client.openCase({ subject: "Where is my order?", body: "…", order_id })
await client.replyToCase(12, "Thanks!")
await client.requestRestock({ product_id: 233, variant_id: 1953, contact_type: "email", email })
const { partner_scripts } = await client.getPartnerScripts() // Klarna messaging and similar
await client.reorder(orderID) // Buy again
const { review_link } = await client.getReviewLink(orderID)
```

## Checkout Kit

Checkout Kit shows hosted checkout full screen instead of an in-app browser:
a title bar with a close button over the checkout page, which ends above the
home indicator so its Pay button stays whole. The page in the sheet tells the app what
happens (loaded, completed, error), the app never runs script in it, and
payment details stay in the page.

| Platform | What to add |
| --- | --- |
| iOS | The `TringifyCheckoutKit` product of the Swift package in `ios/` (iOS 15+). With CocoaPods: `pod 'TringifyCheckoutKit', :path => '<clone>'` (`TringifyCheckoutKit.podspec` is at the repository root). |
| Android | The `android/tringify-checkout-kit` module (minimum SDK 24): `include(":tringify-checkout-kit")` and `implementation(project(":tringify-checkout-kit"))`. |
| React Native | `packages/checkout-kit-react-native` (`@tringify/checkout-kit-react-native`), installed from a clone like the other packages. iOS also needs the `TringifyCheckoutKit` pod line above in the Podfile, then `pod install`; Android compiles the module's sources from the clone. |

### iOS

```swift
import TringifyCheckoutKit

let checkout = try await client.checkout()               // TringifyMobile, or your own POST /cart/checkout
let url = URL(string: checkout.checkoutURL!)!

let sheet = TringifyCheckoutSheet(checkoutURL: url, configuration: .init(tintColor: .systemIndigo))
sheet.onCompleted = { order in showThankYou(order.orderNumber, order.total, order.currency) }
sheet.onCancelled = { /* closed before paying */ }
sheet.onError = { error in if !error.isRecoverable { showRetry(error) } }
sheet.present(from: self)
```

Or `TringifyCheckoutKit.present(checkoutURL:from:configuration:delegate:onEvent:)`
with a `TringifyCheckoutDelegate`. In SwiftUI:

```swift
Button("Checkout") { showCheckout = true }
    .tringifyCheckoutSheet(isPresented: $showCheckout, checkoutURL: checkoutURL) { event in
        if case .completed(let order) = event { lastOrder = order }
    }
```

### Android

```kotlin
TringifyCheckoutKit.present(activity, checkoutUrl, TringifyCheckoutConfiguration(accentColor = 0xFF4F46E5.toInt()),
    object : CheckoutListener {
        override fun onCompleted(event: CheckoutCompletedEvent) = showThankYou(event.orderNumber, event.total, event.currency)
        override fun onCancelled() { /* closed before paying */ }
        override fun onError(error: CheckoutError) { if (!error.isRecoverable) showRetry(error) }
    })
```

Use it on the main thread. `TringifyCheckoutSheet(activity, url, configuration)`
with `listener`, `onEvent`, `show()` and `dismiss()` is the same thing in
parts. The sheet is a plain View API (a full-screen `AppCompatDialog`); there is no
Compose helper, so Compose apps do not get Compose pulled into the module and
apps without Compose do not carry it. From Compose, show it from a click
handler:

```kotlin
val activity = LocalContext.current as Activity
Button(onClick = { TringifyCheckoutKit.present(activity, checkoutUrl, listener = listener) }) { Text("Checkout") }
```

### React Native

```ts
import { addEventListener, preload, presentCheckout, presentSignedInCheckout } from "@tringify/checkout-kit-react-native";

const completed = addEventListener("completed", ({ orderId, orderNumber, total, currency }) => showThankYou(orderNumber));
const cancelled = addEventListener("cancelled", () => {});
const failed = addEventListener("error", ({ code, recoverable }) => { if (!recoverable) showRetry(code); });

// POST /cart/checkout, then checkout: signed in when the shopper session is,
// else its checkout_url:
const session = await presentCheckout(client, { email: "shopper@example.com" }, { tintColor: "#4F46E5" });

// later: completed.remove(); cancelled.remove(); failed.remove();
```

`present(url, options)`, `preload(url)`, `invalidate()`, `dismiss()` and
`addEventListener("loaded" | "completed" | "cancelled" | "error" | "pixel" | "exit", listener)`
(returning `{ remove() }`) work with any checkout URL. The native modules are
`ios/` (Swift, `TringifyCheckoutKitReactNative.podspec`) and `android/`
(Kotlin); they need a rebuild of the app after installing.

### Preloading

Load the checkout before the shopper taps the button, for example when the
cart opens:

| | iOS | Android | React Native |
| --- | --- | --- | --- |
| Preload | `TringifyCheckoutKit.preload(checkoutURL:)` | `TringifyCheckoutKit.preload(context, url)` | `preload(url)` |
| Drop it | `TringifyCheckoutKit.invalidate()` | `TringifyCheckoutKit.invalidate()` | `invalidate()` |

Presenting the same URL shows the loaded page at once. A different URL, a
preload older than `preloadLifetime` (5 minutes by default), one whose load
failed or one that already completed is discarded and loaded again. Drop the
preload when the cart changes. On Android the hidden WebView lives on the
application context; it moves to the sheet's Activity when shown and is
destroyed when it expires, on `invalidate()`, when the system is short of
memory, when the sheet closes and when the Activity is destroyed.

### Signed-in checkout

For a shopper who signed in with the SDK (`/customer/sign-in`), open the
checkout signed in: create the checkout session, then
`POST /checkout-sessions/{id}/sign-in-link` and present its one-time `url`
instead of `checkout_url`. In React Native, `presentCheckout` does this by
itself whenever the checkout session's `signed_in` is true, and
`presentSignedInCheckout(client, checkoutSessionId)` does it for a session you
created yourself. The link works once; do not preload it.

### Styling

| Setting | iOS (`TringifyCheckoutConfiguration`) | Android (`TringifyCheckoutConfiguration`) | React Native (`present` options) |
| --- | --- | --- | --- |
| Light / dark / system | `colorScheme: .light / .dark / .automatic` (automatic: the title bar takes the checkout page's background) | `colorScheme = LIGHT / DARK / SYSTEM` | `colorScheme: "light" / "dark" / "automatic"` |
| Accent | `tintColor` | `accentColor` | `tintColor: "#RRGGBB"` |
| Title | `title` (default "Checkout") | `title` | `title` |
| Ask before closing | `confirmDismiss` (default true) | `confirmDismiss` | `confirmDismiss` |
| "Leave checkout?" text | `leaveConfirmation` | `leaveConfirmation` | `leaveConfirmation` |
| Preload lifetime | `preloadLifetime` (seconds) | `preloadLifetimeMillis` | `preloadLifetime` (seconds) |
| Gateway hosts | `gatewayHosts`, `threeDSHostsAreGateways` | `gatewayHosts`, `threeDSHostsAreGateways` | `gatewayHosts`, `threeDSHostsAreGateways` |

The page follows the color scheme through `prefers-color-scheme`. The store's
own checkout branding stays; in the app, the checkout's back-to-cart link is
hidden (the title bar has its own close button). "Leave checkout?" is asked only
while a checkout, payment link or payment status page shows (or a payment
window is open) and the order is not placed.

### Callbacks

| Event | iOS | Android | React Native |
| --- | --- | --- | --- |
| A payment page loaded: `checkout`, `payment_status`, `confirmation`, `order_status` or `payment_link` | `onLoaded(page)` | `onLoaded(page)` | `"loaded"` `{ page }` |
| The order was placed (once per order) | `onCompleted(CheckoutCompletedEvent)`: `orderID`, `orderNumber`, `total` (`Decimal`), `currency` | `onCompleted(CheckoutCompletedEvent)`: `total` is a `BigDecimal` | `"completed"` `{ orderId, orderNumber, total, currency }` (`total` a decimal string) |
| Closed before the order was placed | `onCancelled()` | `onCancelled()` | `"cancelled"` |
| Something failed | `onError(CheckoutError)` | `onError(CheckoutError)` | `"error"` `{ code, status, message, recoverable, url }` |
| An analytics event the page's pixels received | `onPixelEvent(type, eventID)` | `onPixelEvent(type, eventId)` | `"pixel"` `{ type, eventId }` |
| The shopper left the confirmation or order status page (Continue shopping, the store logo, View in your account); checkout closes | `onExit(action, orderID)`: `.continueShopping` or `.viewOrder` | `onExit(action, orderId)`: `CONTINUE_SHOPPING` or `VIEW_ORDER` | `"exit"` `{ action: "continue_shopping" \| "view_order", orderId }` |

Errors: `expired` (`checkout_expired`: create a new checkout session),
`pageError(code, status)` (`page_error`, an HTTP status of 400 or more, also
for the hand-off URL), `network` (`network_error`: offline, DNS, TLS) and
`appNotInstalled(url)` (`app_not_installed`). Only `appNotInstalled` is
recoverable: checkout stays open and the shopper can choose another way to pay.
iOS also has `TringifyCheckoutDelegate` and `onEvent`; Android has `onEvent`.

Checkout stays on the confirmation page after `completed`, so the shopper sees
it; close it yourself if you prefer (`dismiss()`). Its buttons never open a web
page in the app: Continue shopping and the store logo report `exit` with
`continue_shopping`, View in your account reports `exit` with `view_order` and
the order's id, and checkout closes. Show your shop or the order. A dismissal after
`completed` reports no `cancelled`. Send `pixel`'s `eventID` with the same
event to other analytics SDKs to count it once (see "Events and
deduplication").

### UPI, 3-D Secure and app switching

- Pages on the checkout's origin and on payment gateways (`*.razorpay.com`,
  `*.stripe.com`, `*.paypal.com`, `*.phonepe.com`, `*.paytm.in`,
  `*.cashfree.com`, `*.payu.in`, `*.checkout.com`, `*.klarna.com`, 3-D Secure / ACS hosts and
  a few more; see `gatewayHosts`) load in the sheet.
- Every other main-frame https page also stays in the sheet, because bank
  3-D Secure pages are on hosts nobody can list in advance. The exception is a
  link the shopper taps to a host that is neither the checkout nor a gateway:
  it opens in `SFSafariViewController` (iOS) or Custom Tabs (Android).
- Payment windows (`target="_blank"`, `window.open`) of a gateway or the
  checkout open inside the sheet and close when the gateway closes them; other
  windows open in the in-app browser.
- Payment app links (`upi:`, `tez:`, `phonepe:`, `paytmmp:`, `gpay:`, `bhim:`,
  `credpay:` and any other non-web scheme) go to the system. On Android,
  `intent://` links are started as intents and fall back to their
  `browser_fallback_url`. When no installed app opens the link, `onError`
  reports `appNotInstalled` and checkout stays open.
- When the shopper comes back from a UPI app, checkout's own payment status
  page is polling the payment and moves on by itself; the app does nothing.
- On iOS, opening a payment app needs no `LSApplicationQueriesSchemes` entry.
  On Android 11+, no `<queries>` entry is needed either: the sheet starts the
  intent and handles the "no app" case.

### What the page sends

The sheet loads the checkout URL with `checkout_kit=1` added to its query.
That marks the web view's session, and every payment page it then shows
(`/checkout…`, `/payment-status…`, `/order-confirmation…`, `/order-status…`,
`/pay/…`, with or without a language prefix such as `/en-in/`) includes a
send-only bridge that posts:

```json
{"protocol": "tringify-checkout-kit/1", "type": "checkout:loaded",    "data": {"page": "checkout"}}
{"protocol": "tringify-checkout-kit/1", "type": "checkout:completed", "data": {"order_id": "…", "order_number": "1042", "total": "1499.00", "currency": "INR"}}
{"protocol": "tringify-checkout-kit/1", "type": "checkout:error",     "data": {"code": "page_error", "status": 404}}
{"protocol": "tringify-checkout-kit/1", "type": "checkout:pixel",     "data": {"type": "purchase", "event_id": "…"}}
{"protocol": "tringify-checkout-kit/1", "type": "checkout:exit",      "data": {"action": "view_order", "order_id": "…"}}
```

to `window.webkit.messageHandlers.tringifyCheckout` (iOS), the
`TringifyCheckout` interface's `postMessage(json)` (Android) or
`window.ReactNativeWebView.postMessage(json)`. The sheet accepts a message only
from the main frame of a page on the checkout URL's https origin, with that
`protocol`. On Android it uses the WebView message listener, which exists only
in frames of that origin; WebViews without it get a `@JavascriptInterface`
that is checked against the main frame's URL. The sheet never injects script.

The page sends no payment details: only the order's ID, number, total and
currency, and `checkout:pixel` only for events the page's own pixels may
receive under the shopper's analytics consent. The hand-off URL
(`/cart/handoff/…`) has no bridge: an HTTP error there is reported from the
navigation itself.

If you show checkout in your own `react-native-webview` instead, load
`withCheckoutKitParameter(url)` and read `onMessage` with
`parseCheckoutKitMessage(event.nativeEvent.data)`, after checking the message's
origin and frame yourself.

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

### Age gate

`client.getContext()` carries the store's `age_gate` (null when it is off) and,
per country, `age_gate.required`. Where it is required for the shopper's
country, show your own gate before the catalog with the store's `text`
(`heading`, `body`, `confirm_label`, `decline_label`, `declined_heading`,
`declined_body`; pass `country` and `language` to get it). Keep the answer on
the device for `remember_days` days, or until the app restarts when it is 0,
and ask again if `min_age` rises. On decline, open `decline_url` when it is
set; otherwise show the declined text and keep the gate up.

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
npm run check                                   # builds core, type-checks both React Native packages
(cd android && ./gradlew :tringify-mobile:assembleRelease :tringify-checkout-kit:assembleRelease)
(cd ios && swift build)                         # macOS with Xcode
(cd ios && xcodebuild -scheme TringifyCheckoutKit -destination 'generic/platform=iOS' build)
```

## License

MIT
