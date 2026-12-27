# @ownside/statable

An experimental, independent implementation of the [Statable](https://statable.com/) script. Bundle the ESM package with your application. It sends events directly to `https://statable.com/api/event` and loads no remote code.

## Use the event handler

Import `statable` from `ownside` and add `statable(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **measurement** consent. All five standard events keep their names. Declared custom events are included.

## Typed client

The client reports the current page when it starts, then each navigation to another path. It also reports how long the visitor stayed and how far they scrolled.

```ts
import { createStatable } from "@ownside/statable";

const statable = createStatable({ siteId: 123456789 });
statable.event("signup", { plan: "pro", seats: 3 });
```

`flush()` waits for requests in progress and `dispose()` removes every listener.

## Existing snippets

Remove the remote script and call the installer once. It exposes `window.statable.t`. Statable has no command queue, so call the global after the installer.

```ts
import { installStatable } from "@ownside/statable";

installStatable({ siteId: 123456789 });
window.statable.t("signup", { plan: "pro" });
```

| Script attribute | Option |
| --- | --- |
| `data-id`, or the ID in the URL | `siteId` |
| `data-tracking-api` | `trackingApi` |
| `data-statable-plan="pro"` | `props: { plan: "pro" }` |
| `data-before-send="functionName"` | `beforeSend`, a function or a global's name |

`beforeSend` receives the properties of each page view. Return edited properties, or `false` to skip the page view. If it throws, the page view is still sent.

## Markup

- Add `data-statable-event="Name"` to an element to report clicks, or to a form to report submissions. Other `data-statable-` attributes become properties.
- Links to other websites are reported as `Outbound Link Click` and downloads as `File Download`.
- Declare an error page with `<meta name="status:code" content="404">`.

## Data and consent

- Page views send the full address including its query, the referrer, properties and the declared status. Link events send the address without its query and fragment.
- While the page is open, hiding and showing it sends the time spent so far. Leaving a page sends the time and scroll depth.
- The package uses no cookies and writes no storage. It keeps the visitor number returned by the server in memory.
- Nothing is sent for automated browsers, Do Not Track, Global Privacy Control, or when `analytics_ignore` is `true` in local storage.
- Consent defaults to granted. Pass `consent: false` and call `consent(true)` after the visitor agrees. Withdrawal removes all listeners, cancels requests in progress and forgets the visitor number. A new grant sends a new page view. Events sent while consent is denied are dropped.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin one build of the per-site script, `https://statable.com/js/<site ID>/s.js`, with SHA-256 `91cdc34d4b8cad5ff14bdec9a3ddb89705d13a0dfb39dee64ba5aef1d110fe6e`. Scripts for other sites may differ. The browser tests intercept all traffic, mask durations and hide the test browser's automation marker from both sides.

Known differences:

- The installer takes options and does not read a script element.
- A visit ends after 28 minutes in the background. The original times this in a worker, and this package uses a normal timer that browsers may delay. Unit tests cover this timeout, and the browser cases do not.
- The original also listens for `pushstate` and `replacestate` events that other scripts dispatch on the window. This package does not.
- An invalid site ID throws an error.
