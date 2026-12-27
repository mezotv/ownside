# @ownside/linkedin

An experimental local implementation of the LinkedIn Insight Tag. Imports have no side effects. Run the client in a browser. The package sends data directly to `https://px.ads.linkedin.com`. It never downloads or executes vendor JavaScript.

## Typed client

```ts
import { createLinkedIn } from "@ownside/linkedin";

const tag = createLinkedIn({ partnerId: "1234567", consent: false });

// After the visitor grants marketing consent
tag.setConsent(true);
tag.pageView();
tag.conversion({
  conversionId: 123456,
  conversionCurrency: "GBP",
  conversionType: "PURCHASE",
  conversionValue: 45,
  orderId: "order-123",
  eventId: "purchase-123",
});

// On withdrawal or teardown
tag.setConsent(false);
tag.dispose();
```

Use a numeric ID, digit string, or array of either. The typed client sends events only on explicit calls. Set `websiteActions: true` to start automatic visit, navigation, click and dwell reporting on the first `pageView()`. Use `track({ conversion_id, ... })` for vendor field names. The optional `commandCallback` receives the browser's image load result. This does not confirm attribution.

## Use the event handler

Import `createOwnside` from `ownside` to manage events, consent and page views across vendors. See the [event handler guide](https://ownside.dev/docs/reference/events).

```ts
import { createOwnside, linkedin } from "ownside";

const ownside = createOwnside({
  consent: { marketing: "pending", measurement: "pending" },
  vendors: [linkedin({ conversions: { purchase: 42 }, partnerId: "1234567" })],
});
```

`conversions` maps standard events to your conversion IDs. LinkedIn takes no custom events. Do not also create this account with `createLinkedIn()`, because its events would count twice. Ownside reports it if you do.

## Replace the script tag

Keep the existing partner IDs and queue stub. Replace the remote loader with a bundled call to `installLinkedIn()` after marketing consent.

```ts
import { installLinkedIn, type LinkedInWindow } from "@ownside/linkedin";

const browser: LinkedInWindow = window;
browser._linkedin_data_partner_ids = ["1234567"];
const tag = installLinkedIn();
tag.lintrk("track", { conversion_id: 123456 });

// On teardown
tag.dispose();
```

This drains `lintrk.q`, installs `window.lintrk`, and sends the initial page view unless `_wait_for_lintrk` or `_already_called_lintrk` is set. As in the upstream script, either flag still allows Website Actions. Disable those separately with `installLinkedIn({ websiteActions: false })`. Use one installer per page. Call `dispose()` to remove listeners and restore earlier history methods and globals.

## Data and consent

- Both APIs assume permission unless `consent: false` is passed. Denied events are dropped. `consent: false` at the start means that the visitor has not answered yet, so cookies from an earlier visit stay. `setConsent(false)` stops new requests, clears the in-memory email hash and deletes `li_fat_id` and `li_giant`, also if consent was never granted on this page. Denial and `dispose()` stop requests that have not left the browser yet, and a waiting `commandCallback` then receives `false`. A request that has left usually completes, also when the callback received `false`, and data that reached LinkedIn cannot be recalled. Beacons, which are used when the page is left and as a fallback, and requests passed to the LinkedIn app cannot be stopped. Wait for `commandCallback` before you dispose the tag right after a conversion. If the page grants consent again from an abort listener, the grant counts as the newer choice. After a denied start, the installer sends its automatic page view on the first grant. If a denial stops that page view, a later grant does not send it again.
- The collector receives the page URL by default, including query and fragment. The script reads attribution IDs and writes the `li_fat_id` and `li_giant` cookies from incoming query parameters for 30 and 7 days respectively. Only on LinkedIn domains, these cookie operations additionally require a readable version 1 guest or member advertising preference. This conservative check never grants site permission and does not strip query parameters from the reported page URL.
- Set `diagnostics: true` to report a missing Web Crypto implementation when hashing a valid email. The diagnostic includes partner IDs and page URL. Invalid commands still report errors by default.
- Website Actions can transmit page titles, click labels, DOM attributes including `data-*`, link targets and form metadata. Text masking is best effort. It also covers values with up to three layers of percent encoding, and plus signs used as spaces in a query or fragment. The page URL sent to `/collect` is not masked, as in the original. Keep sensitive values out of those fields. The package never reads entered text from form fields.
- `await tag.setUserData({ email })` on the typed client or `lintrk("setUserData", { email })` on the installer normalizes and SHA-256 hashes a valid address with Web Crypto. Later Website Actions events include the hash. It stays in memory and is excluded from conversion image requests. Passing an empty object clears it. A pending hash cannot overwrite a later update or survive revocation.

## Compatibility

The reference is [Insight Tag 1.0.50](https://snap.licdn.com/li.lms-analytics/insight.min.js), SHA-256 `c4bac3f4492c3f85763386c4a0e7c95db9518ee6bf7540cfa4426c04279d5fa8`. The [browser scenarios](https://ownside.dev/docs/guides/verification) compare intercepted requests and cookies for conversions, attribution and navigation, multiple partners, clicks, email matching and invalid commands.

The browser cases include form controls, overlays, internationalized links, image callbacks, translated pages, stored attribution and simulated iOS and Android bridges. Website Actions convert punycode labels and legacy `%uXXXX` escapes to the display format. Conversion requests keep the original URL.

Live campaign reporting, actual mobile app bridges, older browsers and every DOM or timing variation remain unverified. The local implementation fixes the collector host, masks additional click attributes, and omits most internal diagnostics. Website Actions also mask emails, phone numbers, cards, dates and similar values that are percent encoded in an address, such as `555%20123%204567`. The reference sends these as they are. When a number follows an escape, as in `%20555-123-4567`, the package keeps the escape whole, while the reference masks its digits too. In the callback scenario, the `retry` and `abort-first` profiles deliberately differ. When the first Website Actions POST fails, the reference copies its entire event body into a diagnostic image URL. The package retries delivery and omits that extra request to keep the body out of URL logs. It does not infer consent from missing LinkedIn preferences. The reference always starts with dwell tracking on. The package respects `ORIBILI.enableDwellTracking = false` set by the page beforehand, and keeps that choice and `ORIBILI._DEBUG.disableScript()` after a withdrawal and a new grant. It also reads clicked forms whose fields share a name with a DOM property, such as `<input name="children">`. Website Actions exclusions reflect the pinned version. Recheck them when updating the package.
