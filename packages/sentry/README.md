# @ownside/sentry

An experimental, independent implementation of the [Sentry browser SDK](https://docs.sentry.io/platforms/javascript/). Bundle the ESM package with your application. The client posts envelopes to the ingest address in your DSN, or to your `tunnel`, and loads no remote code. Error monitoring, tracing, logs, metrics, session replay, profiling and the feedback form are all in the package.

## Use the event handler

Import `sentry` from `ownside` and add `sentry(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **measurement** consent. The handler manages startup, withdrawal and disposal. It skips named events and page views.

The client can capture errors after consent. Tracking an order never creates a synthetic error.

Set `capture.webVitals` to `true` on the handler. Sentry uses shared readings for tracing and replay when configured. Without tracing, it sends vitals as metric distributions. Its own error monitoring runs independently of shared error counts.

## Typed client

```ts
import { createSentry } from "@ownside/sentry";

const client = createSentry({
  dsn: "https://public@o0.ingest.sentry.io/1",
  release: "shop@1.4.0",
  environment: "production",
  tracesSampleRate: 0.1,
  replaysSessionSampleRate: 0.01,
  replaysOnErrorSampleRate: 1,
  replay: { block: [".account"] },
  consent: false,
});
client.consent(true);

try {
  checkout();
} catch (error) {
  client.sentry.captureException(error, { tags: { step: "payment" } });
}
await client.flush();
```

The options are those of `Sentry.init` plus the ones below. `client.sentry` has every function of the `Sentry` global. The typed client creates no global.

| Option | Default | Purpose |
| --- | --- | --- |
| `consent` | `true` | Do nothing until consent is `true`. |
| `personalData` | `true` | Allow data that can identify the visitor. |
| `recordReplay` | `true` | Allow replays. |
| `tracing` | On with `tracesSampleRate` or `tracesSampler` | `false`, or options for `browserTracingIntegration`. |
| `replay` | On with a replay sample rate | `false`, or options for `replayIntegration`. |
| `feedback` | `false` | `true`, or options for `feedbackIntegration`. |

## Existing snippets

Remove the remote script and call the installer once, before code that uses `Sentry`.

```ts
import { installSentry } from "@ownside/sentry";

const client = installSentry();
Sentry.init({
  dsn: "https://public@o0.ingest.sentry.io/1",
  integrations: [
    Sentry.browserTracingIntegration(),
    Sentry.replayIntegration(),
  ],
  tracesSampleRate: 0.1,
});
```

With a `dsn` in its options the installer starts at once. Without one it waits for `Sentry.init`. It calls `window.sentryOnLoad` once when the global is ready. A second install returns the current handle. `dispose()` restores the previous global.

Every integration that Sentry publishes as a separate script is already on the global. `Sentry.lazyLoadIntegration(name)` resolves with the local one and makes no request.

## Data controls

- **Consent.** While consent is denied nothing is observed, stored or sent, and API calls do nothing. A withdrawal stops every client that `init` started, not only the last one. Withdrawal removes every listener and wrapper, discards unsent data and the replay buffer, and deletes the stored replay and trace. Granting again starts with the same options. Delivered data cannot be recalled.
- **Earlier visits.** Starting with `consent: false` means that the visitor has not decided yet: a replay session and trace that this tab already stored stay. An explicit `client.consent(false)` always deletes them, also when consent was never granted on this page. Changing `recordReplay` or `allowPersonalData` on a running client deletes them too. `dispose()` keeps them.
- **Tabs.** Consent belongs to one tab, and the package does not tell other tabs about a decision. Your site must call `client.consent(false)` in every open tab. Otherwise another tab keeps sending and stores the visitor again.
- **Personal data.** As in SDK 11, headers, cookies, request bodies, query strings and user details are collected by default. Limit them one by one with `dataCollection`, or all of them with `personalData: false` or `client.allowPersonalData(false)`. That also removes the user and every attribute that starts with `user.` from everything sent, after shared attributes and your callbacks were applied. It masks all replay text and inputs, blocks media, records no canvas images, turns network details off and leaves the name and email in the feedback form and the report dialog empty. A frame from another origin has its own client and needs the same setting. It also leaves the browser out of sessions and the page source out of `contextLinesIntegration`. Error messages, breadcrumbs, tags and other attributes are still sent, without the query strings of the addresses in them. Clean the rest in `beforeSend`, `beforeSendLog`, `beforeSendMetric`, `beforeSendSpan` and `beforeBreadcrumb`. Sentry can derive an address from the connection, which only its project settings control.
- **Addresses.** `dataCollection.urlQueryParams` applies to every address that leaves the page: the page and its referrer, breadcrumbs, names and attributes of spans, logs and metrics, feedback, trace headers, replay URLs, and links and styles in a recording. By default, values under keys such as `token`, `key` or `session` become `[Filtered]`. With `false`, and with `personalData: false`, the whole query is removed. Fragments that hold parameters are treated the same way, and a user name and password in an address always become `%filtered%`. This happens after your callbacks. Paths stay, so keep personal data out of them. The message that a visitor types into the feedback form and attachments are not changed. Text that the page shows is controlled by the masking of the replay.
- **Replays.** Text and inputs are masked and media is blocked by default. `client.recordReplay(false)` stops replays and keeps error monitoring. Both this and `allowPersonalData` restart the client, unless the page has closed it. The feedback form, its screenshot editor and the report dialog are never recorded, also when `unblock` matches them.
- **Frames.** `recordCrossOriginIframes` passes a recording between pages of different origins, so both pages must name each other. Set `allowedParentOrigins` in the frame and `allowedFrameOrigins` in the page around it. Only exact origins count, not `"*"`. Without them nothing is posted or accepted, and the console shows a warning.
- **Storage.** The client sets no cookies. A replay session is kept in `sessionStorage` as `sentryReplaySession` unless `stickySession` is `false`. `linkPreviousTrace: "session-storage"` keeps `sentry_previous_trace`.
- **Delivery.** Events are sent as they happen. Spans, logs and metrics are batched and flushed when the page is hidden. Rate limits in responses are respected, and dropped items are counted in client reports. A failed replay segment is retried three times. As in the original, failed events are not retried.

## Optional features

```ts
import { installSentry } from "@ownside/sentry";

const { sentry } = installSentry();
sentry.init({
  dsn: "https://public@o0.ingest.sentry.io/1",
  tracesSampleRate: 1,
  profileSessionSampleRate: 1,
  profileLifecycle: "trace",
  integrations: [
    sentry.browserTracingIntegration(),
    sentry.browserProfilingIntegration(),
    sentry.feedbackIntegration({ colorScheme: "dark", isEmailRequired: true }),
    sentry.contextLinesIntegration(),
  ],
});
```

A recording of a frame from another origin needs both sides:

```ts
import { createSentry } from "@ownside/sentry";

const dsn = "https://public@o0.ingest.sentry.io/1";
const _experiments = { recordCrossOriginIframes: true };

// On https://shop.example, the page with the frame
createSentry({
  dsn,
  replaysSessionSampleRate: 1,
  replay: { _experiments, allowedFrameOrigins: ["https://pay.example"] },
});

// On https://pay.example, inside the frame
createSentry({
  dsn,
  replaysSessionSampleRate: 1,
  replay: { _experiments, allowedParentOrigins: ["https://shop.example"] },
});
```

| Feature | How to use it |
| --- | --- |
| Tracing | Page loads, navigations, requests, resources, long tasks, interactions, element timing and Web Vitals. Streamed spans by default, or transactions with `traceLifecycle: "static"`. |
| Logs and metrics | `sentry.logger.info()`, `sentry.metrics.count()` and `consoleLoggingIntegration()`. |
| Replay | `sentry.getReplay()` returns `start`, `startBuffering`, `stop`, `flush`, `getReplayId` and `getRecordingMode`. Add `replayCanvasIntegration()` for canvases. |
| Feedback | `sentry.getFeedback()` returns `attachTo`, `createForm`, `createWidget` and `remove`. Screenshots need the browser's screen capture permission. |
| Profiling | `browserProfilingIntegration()` in Chromium. The page must be served with `Document-Policy: js-profiling`. |
| More context | `captureConsoleIntegration`, `contextLinesIntegration`, `extraErrorDataIntegration`, `graphqlClientIntegration`, `httpClientIntegration`, `moduleMetadataIntegration`, `reportingObserverIntegration` and `rewriteFramesIntegration`. |

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin `bundle.tracing.replay.feedback.logs.metrics.min.js` and the separate integration scripts of SDK 11.4.0. The browser tests intercept all traffic. They mask timestamps, generated IDs, browser details and page timings, so the fields are compared and the measured durations are not.

Left out, because only the server or the account has it:

- `showReportDialog` is a script that Sentry's server builds for each project. This package shows its own form and posts to the same `/api/embed/error-page/` address in the publicly known format. That format was not checked against the live service, and project translations and settings do not apply.
- Settings from a project's loader script are code generated per account. Pass the same values as options.
- Source maps, grouping, inbound filters, IP lookup and data scrubbing happen on Sentry's servers.

Deliberate differences:

- Unsent data is discarded on withdrawal. The original has no consent switch and flushes on `close()`.
- `close()` also ends the replay. As in the original it first sends waiting events, but not the replay's buffer, so call `sentry.getReplay()?.flush()` before it to keep the last part. The original goes on recording and uploading after `close()`. Only a report dialog that the visitor submits still sends, as in the original.
- Replays mask the value of hidden inputs with the other inputs. The original records it in plain text.
- Replays always mask fields for payment cards and login secrets, also when `autocomplete` has several words, as in `billing cc-number`, and also selects and text areas. The original compares the whole attribute of inputs only, so `unmask` can reveal the others.
- With `blockAllMedia`, a changed `background-image` never reaches the replay. The original leaves it out of snapshots but sends the image address when a script changes the `style` attribute. Styles that contain an embedded `data:` file are left out too, in every property. The original cuts styles at each semicolon, so the rest of an embedded image stays in the recording. In stylesheets these files are emptied, except for fonts with a font media type. The original records them.
- Replays pass between origins only when both pages name each other. The original posts the recording of a frame to any page around it, and records any frame that posts to it.
- Every address is filtered by `urlQueryParams`. The original filters only some span attributes, and sends the full page address and referrer with errors, breadcrumbs, feedback and replays.
- The first address of a replay has its query before the fragment. The original puts it after the fragment.
- Login details in an address become `%filtered%` everywhere, also in addresses without a scheme such as `//user:secret@host`. The original keeps them in most places.
- A parameter with an address as its value is filtered inside that address too, from the first private key on, as in `next=/x?token=…`. The original only looks at the outer keys.
- Replays never contain this package's own forms. The original records the screenshot editor with `replayCanvasIntegration`, and the form when `unblock` or the masking options allow it.
- Click breadcrumbs of a replay mask `aria-label` and `title` like the recording. The original masks them in the node but not in the message.
- Replay network details also follow `httpBodies` and `httpHeaders`. In the original only the replay options count.
- Replays read a response only when its address is in `networkDetailAllowUrls` and bodies are captured. They read no more than the 150,000 characters that are shown, and stop after half a second. The original also reads responses without a `Content-Length` just to measure them, to the end and also after its timeout, so the browser keeps the whole body in memory. Such a response has no size here, and a longer one that starts like JSON is marked as shortened JSON.
- `fetchStreamPerformanceIntegration` copies only streamed responses. The original copies all of them.
- Requests that may outlive the page (`keepalive`) are counted for all clients together, and until the reply is complete. Browsers allow about 64 KB of them per page. The original counts per client and only until the headers arrive, so the browser can refuse a second large upload, such as a replay segment, which is then sent five seconds later.
- Sessions have no user agent when `httpHeaders` leaves that header out. The original always sends it.
- After `close()` no trace is stored, profiling stops and `sendFeedback()` throws at once. The original keeps storing the trace, and its `sendFeedback()` fails after 30 seconds.
- The feedback form has its own icons, and a text link instead of Sentry's logo. Its variables, class names and layout values match. It is built without Preact, so `feedbackModalIntegration` and `feedbackScreenshotIntegration` return different internals. Each callback runs once, where the original reports a submission from its own button twice and ignores the form callbacks given to `createWidget`. `remove()` removes the host element, and a form opens only while a client runs.
- A page has one replay. A second `replayIntegration()`, also in a later `Sentry.init`, controls the running one and its options are ignored. The original throws. As in the original, a second `Sentry.init` neither closes the first client nor ends its replay, and the replay is then sent through the new client. After a new grant or a permission change only the last `Sentry.init` runs again.
- A failed `fetch` is recorded once when response streams are tracked. The original records it twice.
- A page change in the same millisecond as a click counts as an answer to it. The original can report a slow click.
- `captureConsoleIntegration` skips console calls that the console integration filters out.
- Request headers added for tracing reach `fetch` as a `Headers` object.
- The first session is also sent on `pagehide`, for visitors who leave before the browser is idle.

Accepted without effect: `workerUrl`, because replays are compressed with the browser's `CompressionStream` instead of a worker, `scriptNonce`, because no script is added, and `routeProvider`, which SDK 11.4.0 stores but does not read.

Not measured against the original: redirects and pages restored from the back/forward cache, real screen capture, and browsers other than Chromium. The comparison skips script resource timings and the DNS, connection, TLS and cache phases of a page load, which vary between runs of the original.

`dispose()` restores browser functions including `removeEventListener`. Listeners that the page added while the client was running keep working, but the page can no longer remove them.
