// End-to-end check of the core package against a test store, from Node.
//
//   npm install && npm run build
//   STORE_DOMAIN=test-store.example.com SHOP_KEY=tfpk_... node examples/node-smoke.mjs
//
// Optional: COUNTRY (two-letter code), LANGUAGE, PRODUCT_ID.
// It starts a mobile_app session as a fake iOS app, tracks a page view and a
// product view, adds a product to the cart and opens a checkout session.
// Use a test store: it creates a real cart and checkout session there.

import { EventQueue, TringifyShopClient, TringifyShopError, consentFromATT } from "../packages/core/dist/esm/index.js";

const { STORE_DOMAIN, SHOP_KEY, COUNTRY, LANGUAGE, PRODUCT_ID } = process.env;
if (!STORE_DOMAIN || !SHOP_KEY) {
  console.error("Set STORE_DOMAIN and SHOP_KEY.");
  process.exit(2);
}

const client = new TringifyShopClient({ storeDomain: STORE_DOMAIN, shopKey: SHOP_KEY, language: LANGUAGE });

function step(name, value) {
  console.log(`\n== ${name}`);
  if (value !== undefined) console.log(typeof value === "string" ? value : JSON.stringify(value, null, 2));
}

try {
  // A test advertising ID, sent because tracking is "authorized".
  const { consent } = consentFromATT("authorized", {
    analytics: true,
    personalization: true,
    advertisingId: "6D92078A-8246-4BA4-AE5B-76104861E7DC",
  });
  const landing = `https://${client.storeDomain}/?utm_source=sdk_smoke&utm_medium=app&utm_campaign=mobile_sdk`;
  const created = await client.createSession({
    country: COUNTRY,
    landing_url: landing,
    consent,
    surface: "mobile_app",
    app: {
      platform: "ios",
      app_id: "com.example.tringifysmoke",
      app_version: "1.0.0",
      app_build: "1",
      os_version: "18.0",
      device_model: "iPhone15,2",
      locale: "en-US",
      timezone: "UTC",
    },
  });
  step("session", {
    id: created.session.id,
    surface: created.session.surface,
    expires_at: created.session.expires_at,
    consent: created.session.consent,
  });

  let productId = PRODUCT_ID ? Number(PRODUCT_ID) : undefined;
  let variantId;
  let productURL = `https://${client.storeDomain}/`;
  const listing = await client.getProducts({ limit: 1, ...(PRODUCT_ID ? { ids: PRODUCT_ID } : {}) });
  const product = listing.products?.[0];
  if (!product) throw new Error("The store returned no products.");
  productId = Number(product.id);
  const variants = Array.isArray(product.variants) ? product.variants : [];
  variantId = Number(variants[0]?.id ?? product.default_variant_id ?? product.variant_id) || undefined;
  if (!variantId && product.slug) {
    // Listings carry no variants; the product read does.
    const detail = await client.request("GET", `/products/${encodeURIComponent(product.slug)}`);
    const full = detail.product ?? detail;
    variantId = Number(full.variants?.find((v) => v.available_for_sale)?.id ?? full.variants?.[0]?.id) || undefined;
  }
  if (typeof product.absolute_url === "string") productURL = product.absolute_url;
  step("product", { id: productId, variant_id: variantId ?? null, title: product.title, url: productURL });

  const queue = new EventQueue(client, { flushIntervalMs: 0 });
  const tracked = Promise.all([
    queue.trackPageView({ url: `https://${client.storeDomain}/`, pageType: "home" }),
    queue.trackProductView({ productId, variantId, url: productURL }),
  ]);
  await queue.flush();
  const [pageView, productView] = await tracked;
  step("events", { page_view: pageView.event_id, product_viewed: productView.event_id });

  const added = await client.addToCart([{ product_id: productId, ...(variantId ? { variant_id: variantId } : {}), quantity: 1 }]);
  step("cart after add", { item_count: added.cart.item_count, subtotal: added.cart.subtotal });

  const cart = await client.getCart();
  step("cart", cart.cart.lines.map((l) => ({ id: l.id, title: l.title, quantity: l.quantity, line_price: l.line_price?.display })));

  const checkout = await client.checkoutCart();
  step("checkout", { id: checkout.checkout_session.id, status: checkout.checkout_session.status });
  step("checkout_url", checkout.checkout_session.checkout_url ?? "(none)");
} catch (error) {
  if (error instanceof TringifyShopError) {
    console.error(`\nFailed: ${error.status} ${error.code}${error.field ? ` (${error.field})` : ""}: ${error.message}`);
  } else {
    console.error("\nFailed:", error);
  }
  process.exit(1);
}
