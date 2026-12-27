# @ownside/vercel-speed-insights

An experimental, independent implementation of the [Vercel Speed Insights](https://vercel.com/docs/speed-insights) script. Bundle the ESM package with your application. It measures Web Vitals in the browser, posts them to your Vercel deployment and loads no remote code or settings.

## Use the event handler

Import `vercelSpeedInsights` from `ownside` and add `vercelSpeedInsights(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **measurement** consent. The handler manages startup, withdrawal and disposal. It skips named events and page views.

Speed Insights collects Web Vitals after a grant. Use `vercelAnalytics()` alongside it for page views and named events.

Set `capture.webVitals` to `true` on the handler. Speed Insights uses the shared observer and keeps its own sampling and route settings.

## Typed client

```ts
import { createVercelSpeedInsights } from "@ownside/vercel-speed-insights";

const insights = createVercelSpeedInsights({ route: "/products/[id]" });

// After a client-side navigation, pass the new route pattern.
insights.setRoute({ route: "/cart" });
```

Metrics go to `/_vercel/speed-insights/vitals` on the current site. Enable Speed Insights for the project so that Vercel answers this path. Set `dsn` for a site that is hosted elsewhere, or `endpoint` to send to your own server.

| Option | Script attribute | Purpose |
| --- | --- | --- |
| `beforeSend` |  | Return the event with another `url` to edit it, or `null` to drop it. |
| `consent` |  | Defaults to `true`. |
| `debug` | `script.debug.js` | Log payloads and send nothing. |
| `dsn` | `data-dsn` | The project's DSN. |
| `element` |  | Read the attributes in this table from an existing script tag and follow changes to its route and path. |
| `endpoint` | `data-endpoint` | Where to send metrics. |
| `path` | `data-path` | The path to report when the address is rewritten. |
| `route` | `data-route` | The route pattern. |
| `sampleRate` | `data-sample-rate` | The share of page loads to measure, from 0 to 1. |
| `sdkName`, `sdkVersion` | `data-sdkn`, `data-sdkv` | Identify the integration. |
| `softNavigations` | `data-soft-navs` | Measure client-side navigations in browsers that detect them. Defaults to `true`. |

`flush()` sends the collected metrics and waits for the requests. `dispose()` discards unsent metrics and removes every observer and listener.

## Existing snippets

Remove the remote script and call the installer once. It takes the same options, runs the commands queued in `window.siq` and replaces `window.si`.

```ts
import { installVercelSpeedInsights } from "@ownside/vercel-speed-insights";

installVercelSpeedInsights();
window.si("beforeSend", (event) =>
  event.url.includes("/account") ? null : event
);
```

## Data and consent

- Each metric carries its value, the page address with its query, the route, the navigation type and a random ID. CLS, INP and LCP also carry a CSS selector for the element involved. The batch adds the browser's estimate of the connection type.
- The address is not stripped. Use `beforeSend` to remove private paths or query values.
- Nothing is stored in the browser.
- Consent defaults to granted. Pass `consent: false` and call `consent(true)` after the visitor agrees. Withdrawal discards metrics that have not been sent.
- FCP and TTFB are sent together. Other metrics wait up to 30 seconds, or until the page is hidden. Failed requests are not retried.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin [script.js](https://va.vercel-scripts.com/v1/speed-insights/script.js) 0.1.3 with SHA-256 `d1078cb677b3fc0af4e16605de483fc5c53f5747441117c8a8929d9b82ab0e01`. The browser tests intercept all traffic. They mask durations, metric IDs and the connection type.

Known differences:

- The original reads interactions in an idle callback that can run up to a second later. If the visitor leaves before that, it loses the interaction. This package reads it first, so it can report INP values that the original misses.
- A handler that throws drops the metric and reports the error to the page.
- Consent that is granted again starts a new measurement of the same page, with new metric IDs. The browser replays its earlier entries, so Vercel can receive a second set of values for one page load.
- The installer throws if the original script is already running on the page.

The restore from the back-forward cache is tested with a synthetic event. Firefox and WebKit are not covered by the recorded cases.
