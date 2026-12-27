# @ownside/meta

A local TypeScript client for Meta Pixel. The npm bundle supplies all executable code. Events still travel to `https://www.facebook.com/tr/`, including the document URL, referrer, screen size, and data you provide. Review URLs and event fields for sensitive information before enabling collection.

## Use a typed client

```ts
import { createMetaPixel } from "@ownside/meta";

const pixel = createMetaPixel({
  pixelId: "123456789",
  consent: "revoke",
});

// Call from your consent handler after a grant.
pixel.consent("grant");
pixel.pageView();
pixel.track("Purchase", { currency: "USD", value: 12 }, { eventID: "order-1" });
pixel.trackCustom("FreeTrial", { plan: "pro" });
await pixel.flush();
```

Consent defaults to granted, matching the vendor command API. While consent is revoked, the typed client drops events and keeps only its setup, such as the pixel ID, user data and settings. A grant applies that setup, and only later events are sent. `createFbq()` and `installMetaPixel()` work as the vendor script does: they also queue events and send them in order after a grant. Destroy the client with `pixel.destroy()` to discard queued commands and remove listeners. Revocation and `destroy()` also stop a request that has not left the browser yet. A request that has left usually completes, and data that reached Meta cannot be recalled. The beacons that other browsers than Chrome use for long requests cannot be stopped. If a revocation stops a page view that was already handed to the browser, it is not sent again: `PageView` counts once per pixel and page load, also after a new grant. Events queued while consent is revoked keep the data as it was when you called them. An event sent from an abort listener of a custom `runtime.deliver` counts as sent after the revocation. `flush()` does not wait for image requests, so do not destroy the client right after an event that you want to keep. `flush()` waits for local matching and dispatch. It cannot confirm delivery or attribution.

The first page view is explicit. Duplicate broadcast page views are suppressed. Changes to the URL via history navigation and persisted page restores produce additional page views unless you set `disablePushState: true`. The client is inert during server rendering.

## Use the event handler

Import `createOwnside` from `ownside` to manage events, consent and page views across vendors. See the [event handler guide](https://ownside.dev/docs/reference/events).

```ts
import { createOwnside, meta } from "ownside";

const ownside = createOwnside({
  consent: { marketing: "pending", measurement: "pending" },
  vendors: [meta({ pixelId: "123456789" })],
});
```

Pass custom events with `shareWith: ["meta"]`. Do not also create this account with `createMetaPixel()`, because its events would count twice. Ownside reports it if you do.

## Migrate an existing snippet

Remove the vendor script loader. Keep any initial command queue and install this adapter in the browser once. It drains the queue and sets both global aliases. It refuses to replace an active pixel.

```ts
import { installMetaPixel } from "@ownside/meta";

const fbq = installMetaPixel();
fbq("dataProcessingOptions", ["LDU"], 1, 1000);
fbq("init", "123456789");
fbq("init", "234567890");
fbq("track", "PageView");
fbq("trackSingleCustom", "234567890", "Trial", { plan: "pro" });
```

The adapter writes the `_fbp` and `_fbc` attribution cookies by default. The original does the same when first-party cookies are on for the pixel in Events Manager. If your pixel has them off, pass `firstPartyCookies: false` or queue `fbq("set", "firstPartyCookies", false)`. The adapter doesn't read your Events Manager settings, so it can't find this out by itself.

Use `createFbq()` for an isolated command queue without changing globals. The exported `Command` type lists supported commands, including single-pixel tracking, legacy array pushes, `report*` shortcuts, user properties, and per-pixel metadata. The adapter accepts `eventID` and `event_id` for deduplication.

## Local configuration

Configure Events Manager-style actions as auditable rules in the application.

```ts
const pixel = createMetaPixel({
  pixelId: "123456789",
  rules: [
    {
      pixelId: "123456789",
      trigger: "click",
      selector: "#join",
      event: "Lead",
      data: { plan: "gold" },
    },
    {
      pixelId: "123456789",
      trigger: "url",
      pathname: "/welcome",
      event: "CompleteRegistration",
    },
  ],
});
```

URL rules match the exact pathname on initialization and subsequent navigation. Click and submit rules use the closest matching element. A submit rule observes the browser event before the server confirms the submission. Rules send only explicitly configured fields. Revoked consent suppresses these observations. The `autoConfig`, `smartSetup` and `codeless` switches can disable rules. Manual tracking and history page views remain independent.

- `firstPartyCookies` controls the local `_fbp` and `_fbc` attribution cookies. It is on by default in `installMetaPixel()` and off in `createMetaPixel()` and `createFbq()`. The client writes the cookies when it sends an event, so never while consent is revoked. Revoking consent also deletes both cookies, even if consent was never granted on this page. Two things only mean "not granted yet" and delete nothing: the option `consent: "revoke"`, and `fbq("consent", "revoke")` before the first `init`, which pages use as a default. A visitor's real refusal that arrives before the first `init` therefore keeps the cookies too. To delete them, revoke again after `init`.
- Supply explicit `userData` for advanced matching. Use lowercase two-letter country and state codes, YYYYMMDD dates, and international phone numbers. The client normalizes identifiers and uses Web Crypto SHA-256. Existing 64-digit hex digests are accepted. Requests also include masked character patterns. If hashing is unavailable, the event goes out without the matching fields.
- Configure `dataProcessingOptions` before initialization. Limited Data Use suppresses user property events and scoped matching.
- The client flags iCloud email domains and substitutes a fixed redaction digest for Apple private relay addresses. It never reinterprets an isolated date as a phone number, even when the reference script does.

### Scoped matching

Enable form-derived matching per pixel using a specific element after the user grants consent.

```ts
const form = document.querySelector("#signup");
if (form) {
  const signup = createMetaPixel({
    pixelId: "123456789",
    matchingScopes: new Map([["123456789", form]]),
    rules: [
      {
        pixelId: "123456789",
        event: "Lead",
        trigger: "submit",
        selector: "#signup",
      },
    ],
  });
  // Call signup.destroy() on teardown.
}
```

Every event for that pixel can include a snapshot of eligible email and phone inputs while the element is connected. This includes page views. Form hashes and masked formats use separate fields from explicit `userData`. No contact values are saved on the pixel. Disabling automation or revoking consent stops scoped collection. Regranting consent cannot restart a previously cancelled hash delivery.

Submit rules let the form navigate normally. If matching is still pending at `pagehide`, the client attempts the event once without matching fields using a keepalive request. Revocation and teardown discard pending submissions. The browser can still block delivery.

## Compatibility and limits

The reference is [fbevents.js 2.9.451](https://connect.facebook.net/en_US/fbevents.js), SHA-256 `802349c6c375897a99aa6bdf2b32497c819b5bf9bd63c593bf2c4e4eca54a024`. Chromium fixtures compare intercepted requests for conversion, consent, multiple pixels, advanced matching, single-pixel routing, navigation, user properties, and data processing. Reference configuration only releases the vendor queue. The code that writes `_fbp` and `_fbc` is part of each account's settings, so the comparison turns these cookies off and unit tests cover them. No real ad account or delivery outcome was tested.

The browser test exercises local submit rules, matching scopes, Limited Data Use and teardown. The extended suite covers two-pixel routing for standard events. Account-specific plugins, remote settings, inferred events, vendor form heuristics, the Event Setup Tool, embedded app bridges, Shopify sandbox features, OpenBridge, diagnostic flags, and randomized experiments are outside these comparisons. The local rules provide a manual substitute for selected automatic actions. Matching does not reproduce all regional normalization or validation heuristics. Large requests use a beacon or multipart fetch in place of the vendor's hidden form fallback. Ad blockers, browser restrictions, and future vendor releases can affect results.
