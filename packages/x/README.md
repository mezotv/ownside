# @ownside/x

An independent TypeScript client for [X website conversions](https://help.x.com/en/business-and-advertising/conversion-tracking-for-websites). Importing it is inert. Creating a client in a secure browser context starts tracking. The code runs locally and sends data directly to X. It never downloads vendor JavaScript.

## Use the event handler

Import `x` from `ownside` and add `x(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. The handler forwards page views. Custom events are skipped.

Map each standard event to an event code from your account, for example `x({ pixelId: "abcde", conversions: { purchase: "tw-abcde-abcdf" } })`. Ownside skips events without a code and reports `not_configured`. The client reports the first page on startup, including in manual mode.

## Typed client

Consent defaults to granted, and construction then sends the initial config event. Pass `consent: false` to send and store nothing until `pixel.consent(true)`. Call `pageView()` for subsequent visits.

```ts
import { createXPixel } from "@ownside/x";

const pixel = createXPixel({ consent: false, pixelId: "abcde" });

// After consent is granted
pixel.consent(true);
pixel.event("tw-abcde-abcdf", {
  contents: [{ content_id: "sku-1", num_items: 2 }],
  conversion_id: "order-123",
  currency: "GBP",
  value: 30,
});

await pixel.flush();
pixel.dispose();
```

`flush()` waits for current work to reach the browser transport. It cannot confirm attribution. `dispose()` detaches observers and cancels pending work. It leaves existing cookies intact and cannot retract dispatched requests.

## Existing snippets

Keep the stub and commands. Remove the remote script insertion. Call `installXPixel()` once consent is granted, or with `consent: false` and then `adapter.consent(true)`. The adapter consumes the existing queue and handles subsequent `twq` calls. With consent granted, it also sends the events queued before it was installed.

```ts
import { installXPixel } from "@ownside/x";

const adapter = installXPixel({ dontSetCookie: true });
adapter.command("set", "autoConfig", "false", "abcde");
adapter.command("set", "autoDwellTracking", "false", "abcde");
adapter.command("config", "abcde", { hide_page_location: true });
adapter.command("event", "tw-abcde-abcdf", { value: 42 });
```

The adapter collects what the original collects by default: contact fields in forms anywhere on the page, commerce events in `dataLayer`, and page metadata when X asks for it. To turn these off, pass `matchingScope: false`, `dataLayerTracking: false` or `pageMetadata: false`. The commands in [Data controls](#data-controls) turn them off per pixel. Pass an element as `matchingScope` to read only that form.

Skip the config call above if already queued. The adapter also supports legacy `init`, `track`, object-form `set` and `twttr.conversion.track`, `trackPid` and HTTPS `buildPixel`. Call `adapter.consent(false)` when permission ends and `adapter.dispose()` to remove the adapter. The stub then discards calls until reinstallation.

## Data controls

While consent is denied, events are dropped. The `config`, `init` and `set` commands are kept in memory and repeated after a grant, so a configured page view is sent then. The outcome is the same as when they run directly: `autoAdvancedMatching` set to `"false"`, or a config with `restricted_data_use: "restrict_optimization"`, keeps matching off for that pixel even after a later `"true"` or an unrestricted config. An invalid config does not replace the last valid one. A repeated command uses the data as it was when you called it, not later changes to the same object. With data layer tracking, a grant skips the entries that `dataLayer` already holds, so denied events are not sent later and earlier purchases are not sent again. `consent: false` at the start means that the visitor has not answered yet, so cookies from an earlier visit stay. `consent(false)` cancels pending work and deletes `_twclid`, `_twpid` and `_twsid`, also if consent was never granted on this page. Requests that the browser has already started cannot be recalled. `dispose()` is not a denial and keeps the cookies.

By default the client sends page URLs, referrer, browser characteristics, attribution identifiers, button labels, dwell and leave events. It uses `t.co` and `analytics.twitter.com` (or `analytics.x.com` on X) through image requests or beacons. `dontSetCookie` suppresses writes to `_twclid`, `_twpid` and `_twsid`. Existing cookies can still be read.

The client SHA-256 hashes nonempty top-level email, phone, first and last name and external ID fields. A 64-character hexadecimal value is treated as a digest and sent in lowercase. Hash raw IDs of that form yourself before passing them. When hashing is unavailable the client drops the affected field. The typed client trims and lowercases email like automatic matching. For compatibility with the original script, the `twq` adapter hashes explicit email verbatim. Normalize it before queuing if you want to match automatically collected email. Never place contact details in arbitrary custom fields, page URLs or button text.

The typed client collects more only when you opt in. `installXPixel()` has all three options on. The following example enables them in the typed client. Review the data available on the page first.

```ts
const form = document.querySelector("form#contact");
if (form) {
  const client = createXPixel({
    dataLayerTracking: true,
    matchingScope: form,
    pageMetadata: true,
    pixelId: "abcde",
  });
  // Call client.consent(false) on withdrawal and client.dispose() on cleanup.
}
```

- `matchingScope` reads recognizable contact fields in inputs, textareas and selects inside the specified element and hashes them before sending. It skips disabled controls (including those disabled by a fieldset), hidden inputs, controls inside `[hidden]` or `[inert]`, sensitive field names and accounts excluded by the pinned script. `autoAdvancedMatching` set to `"false"` and `restricted_data_use: "restrict_optimization"` suppress automatic matching. Matching also stays off for visitors in the `Asia/Tokyo` time zone or with a Japanese browser language, even inside a scope. Call `command("set", "autoAdvancedMatching", "true", "abcde")` to allow it for that pixel. A `"false"` setting always wins.
- `dataLayerTracking` reads standard commerce fields on supported Google Tag Manager events and observes future pushes. It also reads the entries from before the start, unless consent was denied in the meantime. Disable per pixel with `dataLayerTracking` set to `"false"`.
- `pageMetadata` permits an analytics image measuring 2×1 to request a report after visible dwell time. The report can include title, description, keywords, social metadata, JSON-LD and microdata. The JSON-LD reader accepts comment and CDATA wrappers, trailing commas and nested graphs. Review these fields even when sensitive schema types are filtered. `autoConfig` set to `"false"` disables metadata and button tracking.

## Verification and limits

Use a browser with ES2022 support, Web Crypto, AbortController and event listener signals. The client handles missing Web Crypto digests by omitting unhashed matching fields. Use HTTPS for full matching support.

Compared with [uwt.js](https://static.ads-twitter.com/uwt.js) version `2.4.15`, SHA-256 `1b3389a8a5ed8c9b9a319194ed0e9ec82e602bee6b4cae9111ac6e8f44a0688c`. Chromium tests intercept every request. The test page supplies a fixed platform version because some Chromium builds omit this hint. The reference fixtures cover explicit conversions, legacy tracking, multiple pixels, matching, attribution, cookie controls and automatic versus disabled clicks. The additional browser test covers local opt-ins and disposal.

The fixed cases include form matching and data layer events with the default settings, suppressed matching, rapid clicks, disabled dwell, URL overrides and legacy conversion methods. Generated session IDs and cookie values differ between independent browser runs.

The client applies `hide_page_location` and `page_location` from a pixel's config to clicks, dwell, page leaves and data layer events too. The original sends the real address with these. The adapter omits the deprecated remote script and iframe builders. It does not recreate deleted attribution cookies on a timer. The data layer uses explicit commerce fields. The original also reads contact details and nested objects there, including from `set` and `config` entries. Dwell tracking checks focus once a second while an iframe has focus and stops on page hide or disposal. Vendor-specific experiments, real embedded browsing contexts and X's downstream processing remain unverified.
