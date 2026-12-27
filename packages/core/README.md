# @ownside/core

Browser operations shared by Ownside providers. Import the subpaths you use. Importing a module does not access the DOM or install global listeners.

| Subpath | Responsibilities |
| --- | --- |
| `/automation` | Read scoped email and phone inputs or structured page metadata. Delegate click and form submit rules to a document or element. |
| `/cookies` | Read ordered raw pairs or a decoded value, enumerate candidate domains and synchronously write a serialized value. Supply trusted attributes. Check the result by reading the cookie back when probing a domain. |
| `/async` | Contain the failure of background work, or wait for a delay that ends with an abort signal. |
| `/crypto` | Hash exact UTF-8 input with Web Crypto, recognize full SHA-256 hex digests or pass them through in lowercase. Normalize provider fields before hashing. Generate version 4 UUIDs using browser randomness even when only `getRandomValues` is available. |
| `/storage` | Read, write or remove values even when the browser can deny access. A null write removes the key. |
| `/navigation` | Share one pair of history wrappers per History object per loaded core module. Dispose each subscription independently. |
| `/lifecycle` | Register one installation per host in a provider-owned registry and release it only if the handle still matches. |
| `/transport` | Attempt a beacon and return false on rejection so the caller can choose a fallback. `privateBeacon` sends a request that outlives the page with only the origin of the site as its referrer, and can report a request that the browser refuses later. Without support for `keepalive` it uses a beacon, which follows the page's own referrer policy. |
| `/request` | Send a request through XMLHttpRequest. A network failure resolves with status 0. Nothing is sent if the signal is already aborted. |
| `/page` | Observe routes and link clicks, recognize local and automated pages, and wait for the document to be parsed. |
| `/client` | Tie work, timers and page globals to consent, install once per page and track unfinished work for `flush()`. |
| `/callable` | Tell an option that is a function from one that is data. |
| `/css-addresses` | Replace the addresses in a stylesheet, a rule or a `style` attribute, also when they are escaped, unquoted or inside `image-set()`. Comments are emptied. |
| `/digests` | Hash synchronously with SHA-256, HMAC-SHA256, SHA-1 or MD5, for vendor protocols that cannot wait. Prefer `/crypto` elsewhere. |
| `/gzip`, `/gunzip` | Compress text or decompress it synchronously. `gunzipSync` throws a `RangeError` for damaged data, also when only the checksum of the header is wrong. |
| `/frames` | Open a vendor page in an invisible, sandboxed frame for cookie matching, and remove it when the signal aborts. |
| `/hints` | Read only requested client hints and handle missing browser support. |
| `/values` | Type and check JSON data from a page or a vendor reply, with safe parsing and copying. `copyInput` copies the plain records and lists that a page passes to a command and shares everything else. |
| `/scroll` | Report scroll thresholds in percent or pixels, each once, until the signal aborts. |
| `/forms` | Report changed form fields with their position, and submitted forms with the button that sent them. Resolve the address of a form. Read a form member that a field with the same name hides. Recognize fields with CSRF tokens and similar values, which code that reads forms by itself must leave out. |
| `/consent-record` | Show the state of Google Consent Mode in `google_tag_data.ics` until the signal aborts. |
| `/youtube` | Follow embedded YouTube players through their messages, without loading the player library. |
| `/vitals` | Measure TTFB, FCP, LCP, CLS and INP until the client is disposed, with or without attribution. |

Each provider owns consent, attribution precedence, cookie lifetime, normalization, event formats, routing and delivery policy. Keep the same core version across providers to share navigation subscriptions. Run `pnpm run build` at the repository root before building a single dependent package directly.

Pass a trusted container to `readContact` only after permission to match contact information. It returns raw, transient values for provider-specific normalization and hashing. It skips disabled, read-only, hidden-attribute and inert controls. Do not rely on CSS visibility to restrict the scope.

`readContactFields` returns each selected email and phone as `{ value, typed }`. The `typed` flag reflects only the input's type attribute. It is true for `type="email"` and `type="tel"`, even when the field is prefilled or autofilled. It is false for a text input identified by autocomplete. Neither value tells you whether a person entered the data.

`readStructuredData` returns the trimmed text of `application/ld+json` scripts that pass `JSON.parse`, along with flat `itemprop` values. It checks JSON syntax only and does not validate JSON-LD semantics. Review the selected markup for sensitive fields before enabling it.

`observeRules(scope, rules, onMatch)` handles dynamically inserted descendants and ignores invalid selectors. If a callback throws synchronously, the observer catches the error and continues checking the remaining rules. Call its disposer on teardown. Check consent in the handler before reading fields or dispatching an event. The module does not store values, execute remote configuration or send requests.

## Web vitals

For multiple vendors, use the [event handler](https://ownside.dev/docs/reference/events) with `capture.webVitals`. It calls `shareVitals()` once per measurement grant. Subscribers can select metrics, choose interim reports and finalize their own readings without stopping other clients. The source owns the interaction threshold, attribution and soft navigation tracking. Use `observeVitals` directly to configure those for one client.

```ts
import { observeVitals } from "@ownside/core/vitals";

const vitals = observeVitals(
  (metric) => {
    if (metric.name === "LCP") {
      console.log(metric.value, metric.attribution.target);
    }
  },
  { reportAllChanges: ["CLS"], softNavigations: true }
);
vitals.finalize();
vitals.dispose();
```

This is an independent implementation of the [published metric definitions](https://web.dev/articles/vitals). `Metric` is a union, so checking `name` narrows `entries` and `attribution`. Create the client only after permission to measure. It reads selectors, resource URLs and page URLs but stores and sends nothing.

Use `observeBasicVitals` when you only need metric values and navigation metadata without attribution or ratings. It drops the selector, resource, and long-animation-frame attribution code from your bundle.

| Option | Behavior |
| --- | --- |
| `metrics` | The metrics to measure. Defaults to all five. |
| `reportAllChanges` | Report interim values for all metrics, or for the listed ones. |
| `softNavigations` | Start a new visit at each soft navigation, for all metrics or for the listed ones. It has no effect in browsers without soft navigation entries. |
| `generateTarget` | Return a string to store instead of the default selector. Use it to leave out IDs or class names. |
| `durationThreshold` | The shortest event considered for INP. Defaults to 40 ms. |
| `includeProcessedEvents` | Keep the event entries behind an INP frame. They hold references to DOM nodes. Off by default. |
| `idPrefix` | The first part of each metric ID. Defaults to `v6`. |

- **Timing of reports.** TTFB arrives after the load event and FCP at the first paint. LCP is final at the first trusted click or key press, or when the page is hidden. CLS and INP are final when the page is hidden. They report again with the same `id` if a later hide finds a different value. `delta` is the change since the previous report, so summing deltas per `id` gives the current value.
- **Visits.** A restore from the back-forward cache starts a new visit with new IDs and the navigation type `back-forward-cache`. An enabled soft navigation does the same with `soft-navigation`. Metrics without soft navigations enabled continue to describe the document load.
- **Hidden and prerendered pages.** Paints after the page was first hidden are ignored. CLS is only reported after a first contentful paint. A prerendered page is not measured until it is activated.
- **Teardown.** `finalize()` reports the current values as if the page were hidden. `dispose()` disconnects the observer, removes all listeners, cancels timers and discards pending values. Each client has its own observer.
- **Browser support.** Chromium reports all five metrics. Other browsers report the metrics whose entry types they support. The interaction count is estimated from interaction IDs when `performance.interactionCount` is missing.

INP input delay and processing time are compared as a sum, because this module splits them for the whole frame as version 6 does. The cache restore is a synthetic `pageshow` event. INP after it is checked against the browser's own event entries, because the library reads interactions in an idle callback and misses one shortly before the page is hidden. This module reads them before its final report. Real cache restores, Firefox and WebKit are not covered.
