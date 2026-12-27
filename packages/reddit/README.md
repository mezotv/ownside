# @ownside/reddit

A browser-only implementation of Reddit Pixel. Bundle the package with your application and remove the remote `pixel.js` loader. The event code runs locally and sends events directly to Reddit.

## Use the event handler

Import `reddit` from `ownside` and add `reddit(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent.

`purchase` becomes `Purchase`. `add_to_cart` becomes `AddToCart`. `generate_lead` becomes `Lead`. `sign_up` becomes `SignUp`. The handler forwards page views. For custom events, include `shareWith: ["reddit"]` in the declaration.

The pixel receives `begin_checkout` as a custom event. For other custom events it receives the name and conversion ID.

## Typed client

```ts
import { createRedditPixel } from "@ownside/reddit";

const pixel = createRedditPixel({
  pixelId: "a2_example",
  consent: false,
  rules: [
    { trigger: "click", selector: "[data-signup]", event: "SignUp" },
    { trigger: "url", pathname: "/thanks", event: "Lead" },
  ],
});

// After consent is granted
pixel.setConsent(true);
pixel.pageView();
pixel.track("Purchase", {
  currency: "USD",
  value: 19.95,
  itemCount: 1,
  orderId: "order-42",
  conversionId: "sale-42",
  products: [{ id: "sku-1", quantity: 1, itemPrice: 19.95 }],
});
pixel.custom("TrialStarted");
await pixel.flush();
pixel.dispose();
```

Supported names are `PageVisit`, `ViewContent`, `Search`, `AddToCart`, `AddToWishlist`, `Purchase`, `Lead`, `SignUp` and `Custom`. Custom event names are truncated to 128 Unicode code points. Use `useDecimalCurrencyValues: false` for the legacy integer value field. URL rules match the exact pathname on initialization and on pathname changes through `popstate`, `pushState` or `replaceState`. Call `pageView()` explicitly on page loads and client-side route transitions. Click and submit rules use `Element.closest()` on the event target.

## Existing snippets

Keep the queue stub and queued calls, remove the remote script, then install once in the browser. If no stub exists, installation supplies `window.rdt`.

```ts
import { installRedditPixel } from "@ownside/reddit";

const handle = installRedditPixel();
const { rdt } = handle;
rdt("init", "a2_example", { disableFirstPartyCookies: true });
rdt("track", "PageVisit");
rdt("track", "Custom", { customEventName: "TrialStarted" });
await handle.flush();
handle.dispose();
```

Installation drains `rdt.callQueue` once and attaches `rdt.sendEvent`. Omit the example initialization and page visit if already queued. A subsequent `init` changes the active pixel. Use separate typed clients for independent pixels.

## Consent and data

- Consent defaults to enabled. With `consent: false`, the client drops commands, including queued calls, until `setConsent(true)`. The typed client then reinitializes. For the adapter, issue `rdt("init", ...)` again after granting consent.
- Revocation and disposal abort pending fetches and remove listeners. `setConsent(false)` also deletes the four cookies listed below, even if consent was never granted on this page. `consent: false` at the start means that the visitor has not answered yet and deletes nothing. Disposal keeps the cookies too. While consent is enabled, use `pixel.setCookies(false)` or `rdt("disableFirstPartyCookies")` to clear cookies and stop cookie use. Re-enable with `setCookies(true)` or `rdt("enableFirstPartyCookies")`. A choice made while consent is denied, including `disableFirstPartyCookies` in `init`, stores nothing and applies after a grant. The latest choice counts, also when a withdrawal overtakes an earlier one. Commands use the data as it was when you called them. Disabling cookies still permits event delivery and direct click attribution. `optOut: true` sends the opt-out flag. The client also accepts `dpm`, `dpcc` and `dprc` for data processing preferences.
- First-party cookies are enabled by default. The client stores a visitor ID in `_rdt_uuid`, a click ID in `_rdt_cid` and supplied email and phone hashes in `_rdt_em` and `_rdt_pn`. Cookies have a 90-day lifetime. If the browser lacks `crypto.randomUUID()`, the client uses `crypto.getRandomValues()` to generate a visitor ID. If both are unavailable, events can still be delivered without a new visitor ID.
- Supply `email`, `phoneNumber`, `externalId`, `aaid` or `idfa` at initialization or on events for matching. These identifiers can carry over to later events. Matching and conversion IDs use asynchronous SHA-256 via Web Crypto and accept precomputed hex digests. Use a secure browser context. Lead IDs, order IDs, transaction IDs and product details are sent in clear form.
- Events include the page origin and path, screen dimensions and filtered referrer. Only `rdt_cid`, `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content` and `utm_name` query parameters are retained. Referrer paths are removed for other hostnames.
- Delivery uses credentialed POST requests to `https://alb.reddit.com/rp`. After a failure, the client uses image requests to `https://alb.reddit.com/rp.gif` and may drop large fields to fit the URL. The client skips the image if required fields alone exceed 8,178 characters. `flush()` waits for queued work and fetches. It cannot confirm image delivery or attribution.

## Optional automation

```ts
const form = document.querySelector("form#signup");
if (form) {
  const client = createRedditPixel({
    pixelId: "a2_example",
    consent: false,
    matchingScope: form,
    pageMetadata: true,
    rules: [{ trigger: "submit", selector: "form#signup", event: "Lead" }],
  });
  // After consent
  client.setConsent(true);
}
```

`matchingScope` reads the first eligible email and telephone fields within the chosen element. Submit rules capture the values at submission time, before the form's own handlers can clear them. Other events read the fields during event preparation, so keep the form present until preparation completes. Reddit receives scored SHA-256 digests in `auto_em` and `auto_pn`. The package keeps these separate from persistent identifiers and skips the wider page scans and scoring heuristics used by the original script.

`pageMetadata` sends the title, description, keywords and selected Open Graph fields. Review this content before enabling it. Enabling metadata stores the pixel ID and metadata flag in the session key `_rdt_cfg`, even with first-party cookies disabled. The cache never enables collection on its own. The client skips metadata on some potentially sensitive pages. Both options default to off and stop when opted out, a data processing mode is set or the adapter has switched pixel IDs. A submit rule fires on submission attempts. Use an explicit event for confirmed conversions.

## Reference coverage

Browser fixtures compare intercepted events with [Reddit Pixel](https://www.redditstatic.com/ads/pixel.js) version `rdt_ee540af4`, SHA-256 `fe80e0ed2a0a92eb32e5fba1f22652995fb9a9b2dbc833dad28a38abfbbc4989`. The cases cover queued calls, commerce, attribution, cookie changes, matching, privacy flags, legacy values, switching pixels, custom name limits, route changes and opt-in automatic matching with page metadata.

The scoped matching case supplies synthetic account settings to the reference. Other cases use an empty configuration response. This package omits remote configuration, Site Event Setup Tool integration, JSON-LD harvesting and internal postMessage diagnostics. Use explicit matching and local rules. Account-specific rules, cross-origin frames, restricted cookies and oversized image requests can behave differently. Live Reddit attribution has not been verified.
