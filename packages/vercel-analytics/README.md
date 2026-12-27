# @ownside/vercel-analytics

An experimental, independent implementation of the [Vercel Web Analytics](https://vercel.com/docs/analytics) script. Bundle the ESM package with your application. It posts page views and events to your Vercel deployment and loads no remote code, including for feature flags.

## Use the event handler

Import `vercelAnalytics` from `ownside` and add `vercelAnalytics(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **measurement** consent. All five standard events keep their names. The handler forwards page views. Declared custom events are included.

The handler turns off automatic views and calls `pageview()` for you. Events carry scalar fields such as `value`, `currency` and `order_id`. Vercel Web Analytics cannot take the nested `items` list.

Set `capture.webVitals` to `true` on the handler. Web Analytics receives shared measurements as named events. Add `vercelSpeedInsights()` for the native Speed Insights dashboard.

## Typed client

The client reports the current page when it starts, then each `pushState` and `popstate` navigation to another path.

```ts
import { createVercelAnalytics } from "@ownside/vercel-analytics";

const analytics = createVercelAnalytics();
analytics.track("signup", { plan: "pro", seats: 3 });
analytics.identify("user-1", { plan: "pro" });
analytics.group("team-1");
```

Events go to `/_vercel/insights` on the current site. Enable Web Analytics for the project so that Vercel answers this path, or set `endpoint` to send to your own server.

| Option | Script attribute | Purpose |
| --- | --- | --- |
| `beforeSend` |  | Return the event, edited or not, to send it. Return `null` or `false` to drop it. |
| `consent` |  | Defaults to `true`. |
| `debug` | `script.debug.js` | Log payloads and send nothing. |
| `disableAutoTrack` | `data-disable-auto-track` | Turn off automatic page views. |
| `endpoint` | `data-endpoint` | The base address of the collector. |
| `endpoints` | `data-view-endpoint` and similar | Complete addresses for `view`, `event`, `identify`, `group` or `session`. |
| `sdkName`, `sdkVersion` | `data-sdkn`, `data-sdkv` | Identify the integration. |

- `pageview({ route, path })` reports a page view. Later events use the same route and path, so call it on each navigation if you use it.
- `reset()` forgets the user and group. `enableCookie()` asks the collector to set its session cookie.
- `flush()` waits for requests in progress and `dispose()` removes every listener.

## Existing snippets

Remove the remote script and call the installer once. It takes the same options, runs the commands queued in `window.vaq` and replaces `window.va`.

```ts
import { installVercelAnalytics } from "@ownside/vercel-analytics";

installVercelAnalytics();
window.va("event", { name: "signup", data: { plan: "pro" } });
```

A script loaded from a path containing `/va/` uses `/va` as its endpoint. Set `endpoint: "/va"` for the same result. The script does not read `data-dsn`, so this package has no option for it.

## Feature flags

Pass flag values with an event as `{ flags: { banner: true } }`, or pass a list of names. If the page declares values in elements with a `data-flag-values` attribute, they are added to page views and to events without explicit values.

## Data and consent

- Page views and events send the full address including its query, and the referrer unless it is on this site. Use `beforeSend` to remove private paths or query values.
- `identify` and `group` store the ID and traits in local storage under `__va_attribution`. Later events carry them until `reset()`.
- Automated and headless browsers send nothing.
- Consent defaults to granted. Pass `consent: false` and call `consent(true)` after the visitor agrees. Events sent while consent is denied are dropped. Withdrawal removes all listeners, cancels requests in progress and forgets the stored user and group. A new grant sends a new page view.
- Starting with `consent: false` means that the visitor has not decided yet: a user and group from an earlier visit stay stored. An explicit `consent(false)` always deletes them, also when consent was never granted on this page. `dispose()` keeps them. The package does not delete the session cookie that the collector sets after `enableCookie()`.
- Consent belongs to one tab, and the package does not tell other tabs about a decision. Your site must call `consent(false)` in every open tab. Otherwise another tab keeps sending and stores the visitor again.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin [script.js](https://va.vercel-scripts.com/v1/script.js) 0.1.3 with SHA-256 `ff99d37b7bef6369731037824f61d0f8007c38e0272bac56fe370ad69914e358` and its [flags module](https://va.vercel-scripts.com/v1/flags/script.js) with `833308fc9eac765db1d42b2a9bc1b5960d7318791132de0c43dc67e7ed588ab8`. To record again, save the flags module as `flags.js` next to the main script. The browser tests intercept all traffic and present an ordinary browser to both sides.

Known differences:

- The installer takes options and does not read a script element.
- Debug mode follows `script.debug.js`, but its messages have different wording. Unit tests cover it, and the browser cases do not.
- The original waits for the flags module before it sends an event on pages that declare flag values. This package sends the event immediately.
- A handler that throws drops the event and reports the error to the page. In the original, the error is an unhandled rejection.
- The installer throws if the original script is already running on the page.
