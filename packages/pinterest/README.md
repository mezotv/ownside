# @ownside/pinterest

Bundle Pinterest Tag event delivery in your application. Updates arrive through npm. This experimental client sends events to Pinterest directly and never downloads Pinterest JavaScript.

## Use the event handler

Import `pinterest` from `ownside` and add `pinterest(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent.

`purchase` becomes `checkout`. `add_to_cart` becomes `addtocart`. `begin_checkout` becomes `initiatecheckout`. `generate_lead` becomes `lead`. `sign_up` becomes `signup`. The handler forwards page views. For custom events, include `shareWith: ["pinterest"]` in the declaration.

## Typed client

```ts
import { createPinterest } from "@ownside/pinterest";

const tag = createPinterest({ tagId: "1234567890123", consent: false });

// Call this after your consent manager grants permission.
tag.setConsent(true);
tag.set({ em: "person@example.test", external_id: "customer-42" });
tag.pageView();
tag.track("checkout", {
  event_id: "order-1",
  value: 12,
  currency: "GBP",
  order_quantity: 2,
  line_items: [{ product_id: "sku-42", product_quantity: 2, product_price: 6 }],
});
await tag.flush();
```

`pageView()` emits Pinterest's `init` event. Use `track("pagevisit")` for the separate conversion event. The optional third argument to `track` is a callback receiving success and an optional error message. A rejected payload reports `Invalid event data`. Revocation or disposal reports `Aborted` for pending events. The optional metadata completion callback runs once on success, failure or cancellation.

The client prepares events in order and sends each one without waiting for previous network responses. Callbacks may finish out of order. Delivery has a five-second budget, including one eligible retry when an event ID is present. Conversions wait up to 500 ms for visitor IDs and optional client hints. Hiding the page skips any remaining wait. Requests use keepalive when their combined in-flight bodies fit within 64 KiB. Browser limits and pending hashing can still prevent delivery on unload. `flush()` waits for the work already queued. Call `dispose()` to abort outstanding requests and stop the client.

## Existing snippets

Remove the remote script loader. Keep the standard `pintrk.queue` stub and commands, then install once in the browser.

```ts
import { installPinterest } from "@ownside/pinterest";

const tag = installPinterest({ consent: false });
tag.setConsent(true); // After consent
tag.pintrk("load", "1234567890123");
tag.pintrk("page");
tag.pintrk("track", "lead", { lead_type: "demo" });
```

The adapter drains pending commands, forwards future calls and queue pushes, and restores the previous stub on disposal, also when its queue is sealed or cannot be extended. It supports `load`, `set`, `setconsent`, `page`, `track`, and `md`. A per-event tag ID and extra fields can be supplied as the fifth and sixth arguments to `pintrk("track", ...)`.

## Optional automation

```ts
const form = document.querySelector("form#signup");
if (form) {
  const client = createPinterest({
    tagId: "1234567890123",
    consent: false,
    matchingScope: form,
    automaticMetadata: true,
    rules: [{ trigger: "submit", selector: "form#signup", event: "lead" }],
  });
  // After consent
  client.setConsent(true);
  client.pageView();
}
```

These three options are independent and disabled by default. They also work with `installPinterest` and apply to the first loaded tag ID. Click and submit rules take a CSS selector, an event and optional `data`. A submit rule reports the attempt. Send confirmed conversions explicitly.

On tracked events, `matchingScope` reads eligible email and international telephone fields in the selected container. The client normalizes and hashes each with SHA-256 before sending `aem` and `aem_ph`. Automatic values are recomputed at preparation time and never written to partner state. Keep the form present until the event is prepared. Explicit partner fields take priority. Metadata collection is separate and can include personal data.

## Data and scope

- Consent defaults to granted for compatibility. With consent denied, events and matching data are dropped. Granting consent only enables future calls. `consent: false` at the start means that the visitor has not answered yet, so storage from an earlier visit stays. `setConsent(false)` aborts pending work, resets partner data and attempts to remove Pinterest attribution storage, including cookies on parent domains, also if consent was never granted on this page.
- The client sends the page URL, referrer, screen dimensions, client hints where available, and supplied fields to `https://ct.pinterest.com/v3/`. Requests include credentials. Set `clientHints: false` to omit high-entropy hints. The `isEU` and `restrictedRegion` settings default to true.
- Supported top-level matching keys such as `em`, `ph` and `external_id` use normalized SHA-256 through Web Crypto. Existing 64-digit hex digests are accepted. The reference also passes 32- and 40-digit hex values through. The package hashes them, because a raw ID can have that form. A partner field that contains an email address is hashed too, under any key. Keep personal data out of URLs, line items and custom fields.
- By default the client stores the configured region flag in session storage, reads attribution cookies and persists `epik` and `epiko` click IDs. Set `partnerData: { fp_cookie: false }` to disable first-party attribution cookies. This refusal also counts while consent is denied and stays in force after a withdrawal and a new grant, until `set({ fp_cookie: true })`. This does not remove click IDs from the page URL.
- On the first event of a page, the client asks `https://ct.pinterest.com/user/` for the IDs that Pinterest knows this visitor by. The request contains the tag ID, the stored click IDs and the hashed partner fields. The reply can store `_pin_unauth` and `_derived_epik` for a year, and later events include them. Without a derived ID, the client asks again on the next conversion after you add or change partner fields. Page views don't repeat the request. It never asks without consent or after `fp_cookie: false`. Set `visitorIds: false` to turn this off.
- Call `reportMetadata()` or `pintrk("md")`, or enable `automaticMetadata` on each page call, to send metadata to `https://ct.pinterest.com/md/`. Review page markup before enabling this. Supported markup includes canonical and language links, Open Graph tags, and basic schema.org JSON-LD and microdata.
- Compatibility targets the pinned browser scripts with an empty account configuration. One fixture enables the reference’s email and phone matching flags on a synthetic form. Remote account rules, full-page matching, randomized metadata schedules, iframe and IP lookups, diagnostic beacons, vendor experiments and platform bridges are outside this implementation. The client uses the visitor IDs of the `/user/` reply and ignores its account settings. The original also copies IDs to local storage, but deletes those copies in every new tab, so the client doesn't create them. Browser comparisons do not validate live attribution or reporting.

## Verification

The comparison covers event requests and cookie attributes with volatile timestamps, browser hints, metadata timings and parameter ordering normalized. Original vendor code stays outside the package.
