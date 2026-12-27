# @ownside/rybbit

An experimental, independent implementation of the [Rybbit](https://rybbit.com/) tracking script. Bundle the ESM package with your application. It sends events directly to Rybbit's cloud, or to your own server, and loads no remote code.

## Use the event handler

Import `rybbit` from `ownside` and add `rybbit(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **measurement** consent. All five standard events keep their names. The handler forwards page views. Declared custom events are included.

Set `capture.webVitals` to `true` on the handler. Rybbit groups shared readings into its native performance report. Other summaries use their event names.

## Typed client

The client reads the site's settings from Rybbit, reports the current page and then each navigation.

```ts
import { createRybbit } from "@ownside/rybbit";

const client = createRybbit({ siteId: "123" });
client.event("signup", { plan: "pro", seats: 3 });
client.identify("user-1", { plan: "pro" });
client.onReady(() => {
  if (client.flag("new-checkout", false)) {
    showNewCheckout();
  }
});
```

Calls made before the settings arrive run afterwards, in order. `flag` and the other readers return the fallback until then. `flush()` waits for the settings and for requests in progress. `dispose()` removes every listener, timer and observer.

## Existing snippets

Remove the remote script and call the installer once. It exposes `window.rybbit`, or the name in `namespace`, with the methods of the original. The original has no command queue, so call the global after the installer. Installing the same namespace again returns the current client.

```ts
import { installRybbit } from "@ownside/rybbit";

installRybbit({ siteId: "123" });
window.rybbit.event("signup", { plan: "pro" });
```

| Script attribute | Option |
| --- | --- |
| `data-site-id` | `siteId` |
| The address of the script, without `/script.js` | `analyticsHost`, by default `https://app.rybbit.io/api` |
| `data-namespace` | `namespace` |
| `data-debounce` | `debounce` |
| `data-skip-patterns`, `data-mask-patterns` | `skipPatterns`, `maskPatterns` |
| `data-tag` | `tag` |
| `data-replay-*` | Fields of `sessionReplay`, for example `sessionReplay: { sampleRate: 20 }` |

In path patterns, `*` stands for one segment and `**` for any number. A pattern that starts with `re:` is a regular expression.

## Dashboard settings

The package fetches these switches from the Rybbit dashboard as data. An option with the same name wins. Pass `remoteSettings: false` to skip the request and use the defaults.

| Option | Default | Reports |
| --- | --- | --- |
| `autoTrackPageview`, `trackSpa` | `true` | The first page and later navigation |
| `trackQuery` | `true` | The query of each address |
| `trackUrlFragments` | `false` | The fragment as part of the path |
| `trackOutbound` | `true` | Clicks on links to other hosts |
| `trackButtonClicks` | `false` | Button labels |
| `trackErrors` | `false` | Uncaught errors from the site's own scripts |
| `trackCopy` | `false` | Copied text. Also needs `captureScope` |
| `trackFormInteractions` | `false` | Changed fields and submitted forms, without values. Also needs `captureScope` |
| `webVitals` | `false` | Web Vitals, once for each page load |
| `featureFlags` | `false` | Evaluates feature flags and reports the first use of each value |

Add `data-rybbit-event="Name"` to an element to report clicks. Attributes that start with `data-rybbit-prop-` become properties.

## Data and consent

- Every event sends the host, path, query, title, referrer, language, screen size and a score of how automated the browser looks.
- With `featureFlags` on, the request that evaluates the flags sends the unmasked path, query and referrer, also from routes in `skipPatterns`. The original does the same, because flags can target visitors by address.
- A route in the fragment, such as `#/cart?step=1`, counts as the path together with its own query, as in the original. `trackQuery: false` does not remove that query. Use `maskPatterns` if it can hold private values.
- `captureScope` names the part of the page where copied text and form activity may be observed. Without it both stay off, whatever the dashboard says.
- `sessionReplay` turns on recording. Without it nothing is recorded, whatever the dashboard says. Input values are masked by default. Other page text is recorded unless it matches `maskTextClass` or `maskTextSelectors`.
- `skipPatterns` applies to recording too. On an excluded route nothing is recorded or uploaded. Recording stops on entry, and changes that were not delivered yet are dropped. Events from before wait in memory and are sent after the visitor leaves the route, or are lost with the page. Recording then starts again with a new snapshot, 500 ms after the navigation or after `debounce` if that is longer. The new page must have replaced the excluded content by then. Give content that can stay longer, or that appears before the address changes, the class `rr-block`.
- `maskPatterns` applies to the page addresses in a recording. A masked address holds the pattern, the query if `trackQuery` is on, and no fragment. A page address that no pattern masks is recorded in full, whatever `trackQuery` says. Addresses inside the page, such as links, are recorded as they are.
- Local storage holds the user ID after `identify`, and a visitor ID when feature flags are on. Session storage holds the sampling decision for replay. The package uses no cookies.
- Nothing is sent when local storage has a `disable-rybbit` entry or `window.__RYBBIT_OPTOUT__` is true. The entry follows the namespace.
- Consent defaults to granted. Pass `consent: false` and call `consent(true)` after the visitor agrees. Until then the settings are not fetched either. Withdrawal cancels requests in progress, stops recording, and removes the stored user, visitor and sampling entries. Calls made while consent is denied are dropped, and so are the queued calls after an `onReady` callback that withdraws it.
- Starting with `consent: false` means that the visitor has not decided yet: entries from an earlier visit stay. An explicit `consent(false)` always deletes them, also when consent was never granted on this page. The `disable-rybbit` entry stays, because the visitor set it. `dispose()` keeps stored values.
- Consent belongs to one tab, and the package does not tell other tabs about a decision. Your site must call `consent(false)` in every open tab. Otherwise another tab keeps sending and stores the visitor again.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin `https://app.rybbit.io/api/script.js` with SHA-256 `e97e5f2f699febec8d2c7625ebdd7839829b24bbb8354bf4eb092bcca4f8fe09` and the recorder it loads, `https://app.rybbit.io/api/replay.js`, with SHA-256 `52c707b90332b83b508bd56d50ce793e7702e34068d2ab00f00759112a399a21`. The browser tests intercept all traffic. They mask timestamps and measured Web Vitals other than layout shift, ignore key order in properties, and leave script elements out of recordings because each side loads differently.

Known differences:

- The installer takes options and does not read a script element.
- Copied text and form activity need `captureScope`, and recording needs `sessionReplay`.
- Invalid path patterns throw an error. The original logs them and continues. Other console messages are omitted.
- Rejected values that are not errors, and errors without an error object, are reported with a stack that has no frames.
- Recording follows `skipPatterns` and `maskPatterns`. The original ignores both for replay: it records and uploads excluded routes, with their full addresses.
- Recording uses [`@ownside/replay`](https://ownside.dev/docs/reference/replay) instead of rrweb, with the differences listed there. The cases compare complete snapshots, DOM changes, input, masking, clicks, focus, scrolling, batching, retries and the server's replies. These differences were seen:
  - Blocked elements carry a `needBlock` marker.
  - Values of hidden inputs are masked with the other inputs. The original records them in plain text.
  - Links that contain only a fragment are recorded as written instead of as full addresses.
  - A click on a checkbox can be recorded in a different order from the change it causes. The same applies to several fields that a script changes at once.
  - Node numbers start again when a recording is restarted.
- Canvas, fonts, media, frames and the 60-second and 500-event snapshots of a recording were not compared with the original. Neither were partial sample rates or the 20-second limit for Web Vitals.
