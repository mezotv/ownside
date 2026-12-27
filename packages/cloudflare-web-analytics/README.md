# @ownside/cloudflare-web-analytics

An experimental, independent implementation of the [Cloudflare Web Analytics](https://www.cloudflare.com/web-analytics/) beacon. Bundle the ESM package with your application. It sends events directly to `https://cloudflareinsights.com/cdn-cgi/rum` and loads no remote code.

## Use the event handler

Import `cloudflareWebAnalytics` from `ownside` and add `cloudflareWebAnalytics(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **measurement** consent. The handler manages startup, withdrawal and disposal. It skips named events and page views.

Cloudflare collects performance measurements on its own schedule.

Set `capture.webVitals` to `true` on the handler. Cloudflare uses the shared readings for its vitals beacon. Its own page views still include load timings.

## Typed client

The client reports the current page after it has loaded, then each client-side navigation. It sends Web Vitals when the visitor leaves a page or hides it.

```ts
import { createCloudflareWebAnalytics } from "@ownside/cloudflare-web-analytics";

const client = createCloudflareWebAnalytics({ token: "YOUR_SITE_TOKEN" });
```

`flush()` waits for page views in progress. `dispose()` removes every listener and observer. Cloudflare Web Analytics has no custom events.

## Existing snippets

Remove the remote script and call the installer once. Its options have the names used in the `data-cf-beacon` attribute. It publishes them as `window.__cfBeacon`, as the original does. Settings that are already in that global win.

```ts
import { installCloudflareWebAnalytics } from "@ownside/cloudflare-web-analytics";

installCloudflareWebAnalytics({ spa: true, token: "YOUR_SITE_TOKEN" });
```

| Option | Default | Purpose |
| --- | --- | --- |
| `token` | Required | The site token |
| `spa` | `true` | Report client-side navigation. `false` or `0` turns it off, and `2` uses the browser's soft navigation entries where they exist |
| `send.to` | Cloudflare | Another address for events |
| `forward.url` | None | Also send page views to this address |
| `version`, `icTag` | None | Values from an automatically injected snippet. With `version`, events go to `/cdn-cgi/rum` on your own site |
| `serverTiming` | None | `name` selects Server-Timing metrics. `location_startswith` adds resources with matching addresses |

If Cloudflare injects its beacon into your pages automatically, turn that off first. Otherwise every page is counted twice.

## Data and consent

- Page views send the address and referrer without credentials, query or fragment, a random ID for the page view, load timings, heap size where the browser reports it, and the browser, engine and system versions.
- Web Vitals include the selector, position and size of the elements that caused them, the address of the largest image and the type of the slowest interaction.
- The package uses no cookies and no storage.
- Consent defaults to granted. Pass `consent: false` and call `consent(true)` after the visitor agrees. Withdrawal removes all listeners, cancels page views in progress and discards collected Web Vitals. A new grant reports the current page again.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin version 2026.10.1 of `https://static.cloudflareinsights.com/beacon.min.js` with SHA-256 `637381256384554e1cc3309a62fb238a51b83e7f10b2a56d8ba15dbc73ca762e`. The browser tests intercept all traffic. They mask random IDs, durations, paint times, heap and transfer sizes, and ignore whether the connection needed a secure handshake.

Known differences:

- The installer takes options and does not read a script element or the query of its address.
- A missing token throws an error. The original stays silent.
- The original adds missing language features such as `Array.prototype.at` to old browsers. This package adds nothing and needs a modern browser.
- In browsers without navigation timing entries, page views carry no load timings. The original uses the older `performance.timing` there.
- The original avoids beacons in Chrome 80 and older. This package always uses them where they exist.
