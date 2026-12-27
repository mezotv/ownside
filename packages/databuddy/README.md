# @ownside/databuddy

An experimental, independent implementation of the [Databuddy](https://www.databuddy.cc/) tracking script. Bundle the ESM package with your application. It sends events directly to Databuddy, or to the address in `apiUrl`, and loads no remote code.

## Use the event handler

Import `databuddy` from `ownside` and add `databuddy(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **measurement** consent. All five standard events keep their names. Declared custom events are included.

Set `capture.webVitals` to `true` on the handler. Databuddy uses shared readings for its native metrics. It also measures frame rate. Other summaries use their event names.

## Typed client

The client reports the current page, each navigation, and how long and how actively each page was used.

```ts
import { createDatabuddy } from "@ownside/databuddy";

const client = createDatabuddy({ clientId: "your-client-id" });
client.track("signup", { plan: "pro", seats: 3 });
client.identify("user-1", { plan: "pro" });
client.setGroupTraits("company", "acme", { size: 40 });
```

Events wait up to five seconds and leave in batches. `flush()` sends them now, and `unload()` hands them to the browser before the page closes. `dispose()` drops what waits and removes every listener, timer and observer.

## Existing snippets

Remove the remote script and call the installer once. It exposes `window.databuddy` and `window.db` with the methods of the original, `window.databuddyOptOut()` and `window.databuddyOptIn()`, and `window.databuddyReplay` when `replay()` from `@ownside/databuddy/replay` is passed. Installing again returns the current client.

```ts
import { installDatabuddy } from "@ownside/databuddy";

installDatabuddy({ clientId: "your-client-id", trackWebVitals: true });
window.databuddy.track("signup", { plan: "pro" });
```

To record sessions, import `replay` from `@ownside/databuddy/replay` (or `ownside/databuddy/replay`) and pass it in:

```ts
import { installDatabuddy } from "@ownside/databuddy";
import { replay } from "@ownside/databuddy/replay";

installDatabuddy({
  clientId: "your-client-id",
  replay: replay({ maskText: false }),
});
```

Each `data-*` attribute of the script becomes the option with the same name in camel case, so `data-track-web-vitals` is `trackWebVitals`. The installer also reads `window.databuddyConfig`. Its own options win.

| Option | Default | Purpose |
| --- | --- | --- |
| `trackErrors`, `trackWebVitals`, `trackNetwork` | `false` | Report uncaught errors, Web Vitals and the timing of requests |
| `trackOutgoingLinks` | `false` | Report clicks on links to other sites |
| `trackAttributes` | `false` | Report clicks on elements with `data-track` |
| `trackInteractions` | `true` | Count clicks, keys, copies, scrolling and form use |
| `trackHashChanges` | `false` | Treat the fragment as part of the page |
| `replay` | None | Record sessions. Pass `replay({ maskText, recordIframes })` from `@ownside/databuddy/replay` |
| `identifyFrom` | None | Identify the user of `better-auth`, `next-auth`, `clerk`, `supabase` or `workos`. WorkOS also needs `getWorkOSUser` |
| `linkDomains`, `cleanUrl` | None, `true` | Pass the visitor on to your other domains, and remove the IDs from the address on arrival |
| `maskPatterns`, `skipPatterns`, `stripParams` | None | Replace parts of paths, skip pages and leave out fields |
| `beforeSend`, `filter` | None | Edit or drop events |
| `samplingRate` | `1` | The share of sessions to report. Custom events are always sent |
| `batchSize`, `batchTimeout`, `enableRetries`, `maxRetries`, `initialRetryDelay` | `10`, `5000`, `true`, `3`, `500` | Control delivery |
| `usePixel` | `false` | Send events as images |
| `anonymizeVisitorIds`, `apiUrl`, `ignoreBotDetection`, `sdk`, `sdkVersion` |  | As in the original |

## Data and consent

- Page events send the address without its query, title, referrer, viewport size, time zone, language and campaign parameters.
- `captureScope` names the part of the page where elements may be named in rage clicks, dead clicks and form fields. Without it these are only counted.
- Recording starts at the first interaction. Field values are always hidden, and other text is hidden unless `maskText` is `false`. Add `data-replay-block` or `rr-block` to leave an element out, `rr-mask` to hide its text and `data-replay-unmask` to show it.
- Local storage holds the visitor ID, the user ID after `identify`, click IDs from advertisements, opt-out reports and temporary refusals. Session storage holds the session. The package sets no cookies.
- Consent defaults to granted. Pass `consent: false` and call `consent(true)` after the visitor agrees. Until then nothing is stored, sent or deleted, and a returning visitor keeps their ID. `consent(false)` drops waiting events and removes the stored visitor, also when tracking has stopped or never started.
- Other open tabs do not hear of a refusal. Call `consent(false)` in every open tab of the site, or a tab that still has consent keeps sending and stores its data again.
- `databuddy.options.disabled` is read again before every event. While it is `true`, nothing is sent and `disabledReason` is `"config"`. The stored visitor stays. Set it to `false` to continue. `databuddyOptIn()` also continues, with the settings of the page, unless `databuddyConfig.disabled` is `true` or `consent(false)` is in force.
- `forgetVisitor()` removes the stored visitor and goes on with a new one. Use `consent(false)` to stop as well.
- `consent` can also be a function, and `consentCookie: "name=value"` follows a cookie. Both are checked again before anything is stored or sent.
- `optOut()` also asks Databuddy to delete the visitor's data. This sends one request with the visitor's IDs. The original does the same when a consent function or cookie refuses a known visitor, and so does the package.
- `optOut()`, `clear()` and `forgetVisitor()` keep `databuddy_forgotten_clicks` or `db_fc` (short fingerprints of old click IDs) and `databuddy_url_ids_reset`, as the original does, so that old IDs in an address are not used again. `consent(false)` removes these marks and ignores the old IDs until the page closes.
- Global Privacy Control counts as an opt-out.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin these files. The browser tests intercept all traffic.

| File | SHA-256 |
| --- | --- |
| `https://cdn.databuddy.cc/databuddy.js` | `41b606477d4fc5371f4c3947d0e5df94cb590753cd3bb48a9f90e6aa4a2f92df` |
| `https://cdn.databuddy.cc/auth.js`, the sign-in providers | `d553d3cff5a62865e32ba5e574caed31ba45be11bc40332615bfa306e6c16744` |
| The recorder that `databuddy.js?withReplay=true` adds | `2026d948e666b844467ddfdf75653a017254490625db960cc6a5da5a75ee2cbe` |

The cases fix the clock and the random IDs. They mask measured times and the size of the page itself. Recordings are compared in a reduced form: script elements and pointer movement are left out, and click positions are rounded down to whole pixels.

Known differences:

- The installer takes options and does not read a script element.
- Element names need `captureScope`.
- `consent(false)` does not send a deletion request. Use `optOut()` for that.
- Events in an open unload request do not return to the queue when that request fails after tracking was turned off. The original can send them again if tracking is allowed later.
- The code for sign-in providers is part of the package. The original loads it separately, so its first events can leave later.
- Session replay lives in `@ownside/databuddy/replay` (or `ownside/databuddy/replay`) so applications that do not record sessions do not bundle the recorder.
- Recording uses [`@ownside/replay`](https://ownside.dev/docs/reference/replay) with these differences:
  - Frames from other origins are not recorded, and `databuddyReplay.frameInput` is missing. The original can join them when they run Databuddy too.
  - A replaced text node is recorded as a removal and an addition. The original records a changed text.
  - The contents of a frame are recorded just after the first snapshot, so an early click can come before them.
  - Click positions are whole pixels.
  - Addresses in styles are cleaned in every event, also in rules that a script adds or replaces, in adopted stylesheets and in changed `style` elements. Escaped addresses and those in `image-set()` or `@import` count too. Comments in styles are left empty.
- Not compared with the original: recordings that reach a size, time or idle limit, restarted recordings, the refusal of single pages by Databuddy, changes made in another tab, prerendered pages and retries after server errors. A unit test covers one retry.
