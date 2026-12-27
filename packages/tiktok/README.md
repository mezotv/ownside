# @ownside/tiktok

A local browser implementation of the TikTok Pixel. The package imports no vendor scripts or remote settings. Events still go to `https://analytics.tiktok.com`. Instantiate the client in a secure browser context after obtaining marketing consent.

## Use the event handler

Import `tiktok` from `ownside` and add `tiktok(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent.

`purchase` becomes `Purchase`. `add_to_cart` becomes `AddToCart`. `begin_checkout` becomes `InitiateCheckout`. `generate_lead` becomes `SubmitForm`. `sign_up` becomes `CompleteRegistration`. The handler forwards page views. For custom events, include `shareWith: ["tiktok"]` in the declaration.

## Typed client

```ts
import { createTikTokPixel } from "@ownside/tiktok";

const pixel = createTikTokPixel({ pixelId: "YOURPIXELID" });
pixel.pageView();
pixel.track(
  "Purchase",
  {
    value: 40,
    currency: "GBP",
    contents: [{ content_id: "sku-42", quantity: 2 }],
  },
  { event_id: "order-123" }
);
await pixel.flush();
```

Use the same event ID for the corresponding server event. The client maps legacy names such as `CompletePayment` to `Purchase`. `flush()` waits for queued local work and dispatch. It cannot confirm receipt.

Call `page()` or `pageView()` for the initial page view. Subsequent calls on the same view are deduplicated. Queued events retain the page URL, referrer and navigation index from when they were accepted. The client observes history and hash changes after the first page view unless `history: false` is set. Call `dispose()` on teardown to remove listeners and cancel pending work.

## Migrate the base snippet

Keep the queue stub, queued commands and per-pixel records. Remove both the script insertion and any original loader that would fetch it. If the stub has no `_i` record yet, load the ID through the installed adapter.

```ts
import { installTikTokPixel } from "@ownside/tiktok";

const ttq = installTikTokPixel({ metadata: false, clicks: false });
const pixel = ttq.load("YOURPIXELID");
pixel.page();
ttq.track("Contact");
ttq.instance("YOURPIXELID")?.track("Lead");
```

The adapter drains `ttq` and `ttq._i` queues, exposes `window.ttq`, broadcasts commands to loaded pixels and supports per-ID targeting. Skip the explicit page call when already queued. `dispose()` restores the previous queue. Match the reference's automatic collection by setting `metadata: true` and `clicks: true`. Both options default to true for the adapter and false for the typed client.

## Local event rules and matching

```ts
const form = document.querySelector("#signup");
if (form) {
  const signup = createTikTokPixel({
    pixelId: "YOURPIXELID",
    matchingScope: form,
    metadata: true,
    structuredData: true,
    rules: [
      { trigger: "url", pathname: "/signup", event: "ViewContent" },
      { trigger: "submit", selector: "#signup", event: "Lead" },
      { trigger: "click", selector: "#demo", event: "Contact" },
    ],
  });
  signup.page();
  // Call signup.dispose() on teardown.
}
```

URL rules match the exact pathname once per tracked page view. Click and submit rules use delegated selectors and only fire while consent is granted. A submit rule sees an attempted submission before the server responds. Avoid tracking the same action with a manual call and a rule. Pass settings to `ttq.load(id, settings)` for individual accounts. Options passed to `installTikTokPixel` apply to every loaded pixel and take precedence.

`matchingScope` opts into reading email and telephone inputs inside that connected element for granted `track` calls, including click and submit rules. Matching applies only to the current event. Explicit identity fields take priority. URL rules and automatic metadata do not scan contact fields. The client sends queued events before the separate identity enrichment report. It does not add later identity data to an earlier conversion.

If navigation triggers `pagehide` while a submit rule is waiting for matching, the client attempts delivery once using the original page and event properties. Each submit uses the cookie choices and available identity fields from earlier commands, including explicit external IDs and precomputed hashes. The client skips unfinished hashes and never substitutes raw contact values. A field whose new value is still being hashed, or whose hash failed, is left out rather than sent with its earlier value. A failed hash does not affect the other fields. An email address as `external_id` is hashed too. Commands use the data as it was when you called them.

With granted consent, `pagehide` also saves queued cookie preferences and attempts a keepalive request for each choice, even without a submit rule. A `disableCookie()` queued after the last submit clears `_ttp` before navigation completes. If the browser restores the page, the queue resumes without repeating these requests. Holding or revoking consent suppresses both fallback paths.

When the first accepted command is an `identify` with usable identity data, the session captures the landing page's `ttclid` before the deferred enrichment report.

`structuredData: true` together with `metadata: true` enables selected commerce fields from flat Product, Offer and AggregateOffer JSON-LD and microdata. Nested schemas, unknown fields and non-commerce types are excluded. Review public product markup before enabling collection. Keep customer information out of these fields.

## Data controls

- Both clients default to granted. Set `consent: "hold"` or call `holdConsent()` to buffer commands in memory. `grantConsent()` releases held commands. `revokeConsent()` drops held and pending work, clears in-memory matching state and suppresses new events until granted. No revocation telemetry is sent. Every revocation, including `consent: "revoke"` at the start, also deletes `_ttp`, `ttclid`, `_tt_enable_cookie`, the `ttcsid` visit cookies and the session storage entries. A stored refusal of cookies (`_tt_enable_cookie=0`) stays. Holding consent and `dispose()` keep stored data. Requests already sent cannot be recalled.
- Event payloads include the URL, referrer, browser information, session and page IDs, and supplied properties. Automatic metadata includes the page title, description, keywords and social tags, including repeated Open Graph images and Twitter cards. Clicks include text, DOM path and position for buttons and links. Keep sensitive values out of those fields.
- `identify()` accepts user-supplied matching data. Email, phone number and names are SHA-256 hashed with Web Crypto unless already supplied as digests. Use international phone format. **External ID and location fields are forwarded as supplied.** Use only pseudonymous external IDs. An external ID that is an email address is the exception: the client lowercases and hashes it. Form scanning is off by default.
- The client stores platform, session identifiers and click context in session storage. The `ttclid` parameter of the page URL creates a one-day attribution cookie. Without one, the client reads it from the referrer, like the original. This keeps a click when a redirect drops the parameter. The same click keeps its first timestamp. This is independent of the anonymous visitor cookie. `cookies: true` allows `_ttp`, otherwise the client checks the stored `_tt_enable_cookie` preference unless explicitly disabled. `enableCookie()` and `disableCookie()` persist a 90-day preference and contact the corresponding cookie endpoint using a fetch whose response is never executed. Disabling cookies removes `_ttp` and the visit cookies. A stored refusal overrides `cookies: true` until `enableCookie()`. `disableCookie()` also records the refusal while consent is revoked, without contacting TikTok. Gate the entire client on consent to prevent attribution storage.
- `cookies: true` stands for the account setting that allows first-party cookies. It also creates `ttcsid` for the site and `ttcsid_<pixel ID>` for each pixel, which last 90 days. They hold a random visit ID, a visit count and the time of the last event. A new visit starts after 30 minutes without events. Every event then includes the visit IDs and count. Calling `enableCookie()` alone doesn't create them, the same as in the original.

## Comparison coverage

The [reference scenarios](https://ownside.dev/docs/guides/verification) use a synthetic ID with the external browser build of pixel.js 2.2.1. They compare page and commerce events, custom events, duplicate suppression, per-pixel queues, click attribution, button and metadata actions, history, explicit matching, visit cookies, click IDs from the referrer, and consent. They normalize generated IDs, browser strings, timestamps and performance diagnostics. No live conversions were sent or verified.

The loader also varies by country and account. Review changes to all three files before updating pinned digests. The harness intercepts requests in Chromium and verifies each local script before execution.

## Limits

The visit cookie leaves out the scroll and click positions that the original appends to `ttcsid`. The landing-page and engaged-session events of some accounts are missing too.

The extended suite compares broadcast and single-pixel aliases. A separate browser test covers local rules, form hashing, metadata filtering and consent. Remote account plugins and rules, in-app bridges, Shopify, vendor form heuristics, performance measurement, detailed interaction history and private SDK APIs remain unsupported. Revocation always discards held commands, even when the reference replays them after a later grant. The client defers session storage until a granted event. Automatic collection covers a subset of DOM elements. Consent buffering is memory-only, and multiple pixels maintain independent page state. The reference may request executable cookie endpoints. This client only uses inert requests. Mobile environments, real campaign attribution and every cookie policy remain unverified.
