# @ownside/segment

An experimental, independent implementation of Segment's [Analytics.js 2.0](https://segment.com/docs/connections/sources/catalog/libraries/website/javascript/). Bundle the ESM package with your application. The client downloads the account settings from `https://cdn.segment.com` as JSON, posts events to `https://api.segment.io/v1` and loads no remote code.

## Use the event handler

Import `segment` from `ownside` and add `segment(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. All five standard events keep their names. The handler forwards page views. For custom events, include `shareWith: ["segment"]` in the declaration.

Check your destinations before granting marketing consent. The handler sends page and track calls and turns off the initial automatic page view.

## Typed client

```ts
import { createSegment } from "@ownside/segment";

const analytics = createSegment({ writeKey: "example-write-key" });
await analytics.page("Docs", "Install");
await analytics.identify("user-1", { plan: "pro" });
await analytics.track("Order Completed", { revenue: 32.5 });
await analytics.flush();
```

- `track`, `page`, `screen`, `identify`, `group` and `alias` accept the arguments of the original and resolve with the event context once the event was handled. `context.failedDelivery()` names the reason when Segment refused it.
- `reset`, `setAnonymousId`, `ready`, `on`, `register`, `deregister`, `addSourceMiddleware` and `addDestinationMiddleware` also work before the settings arrive.
- `analytics.client` holds the full Analytics.js object once it is ready. Use it for `user()`, `group()`, `trackLink`, `trackForm`, `off`, `once`, `debug`, `timeout` and `queryString`.
- `flush()` waits for queued events and sends open batches. `dispose()` removes listeners, timers and the page global.

Options include everything that `analytics.load` accepts, such as `integrations`, `storage`, `cookie`, `user`, `group`, `plan`, `retryQueue`, `useQueryString`, `initialPageview`, `disable`, `disableClientPersistence`, `highEntropyValuesClientHints` and `updateCDNSettings`. Set `cdnURL` for a proxy. Pass `settings` to skip the download.

## Existing snippets

Keep the snippet's stub and its calls, and remove the part that adds the script. Call the installer once. It reads the write key and options from the stub, drains the queue and replaces `window.analytics`.

```ts
import { installSegment } from "@ownside/segment";

const analytics = installSegment({ writeKey: "example-write-key" });
window.analytics.track("Signed Up");
analytics.dispose();
```

Set `globalKey` when the snippet uses another name. A second call returns the current handle. `installSegment` throws when neither the options nor the stub contain a write key. The original logs an error instead.

## Data and consent

- Consent defaults to granted. Pass `consent: false`, then call `analytics.consent(true)` after permission. While consent is denied, the package makes no request, writes no storage and drops events, including those that a snippet queued.
- Withdrawal resets the user and the group, cancels batches and retries, and deletes saved events of this write key. It also works before the settings arrive. A client that the page kept works on after withdrawal, but it sends nothing and holds its values in memory. Identify the user again after a later grant. Delivered events cannot be recalled.
- Starting with `consent: false` means that the visitor has not decided yet: values from an earlier visit stay. An explicit `analytics.consent(false)` always deletes them, also when consent was never granted on this page. It removes cookies with and without a `Domain`. Scripts cannot delete cookies that a server marks `HttpOnly`. `dispose()` keeps stored values.
- Consent belongs to one tab, and the package does not tell other tabs about a decision. Your site must call `analytics.consent(false)` in every open tab. Otherwise another tab keeps sending and stores the visitor again.
- Identifiers and traits stay in cookies and local storage as `ajs_anonymous_id`, `ajs_user_id`, `ajs_user_traits`, `ajs_group_id` and `ajs_group_properties`. Waiting events stay under `persisted-queue:v1:`. Set `disableClientPersistence` to keep all of them in memory.
- Every event carries the page address with its query, the referrer, title, user agent, client hints, locale, time zone and `utm_` parameters. The page address can run calls through `ajs_uid`, `ajs_aid`, `ajs_event`, `ajs_trait_` and `ajs_prop_`. Set `useQueryString: false` to ignore them.
- The client sends a sample of its own counters to `https://api.segment.io/v1/m`, as the account settings ask. It never adds event data to them.

## Destinations and account code

Segment loads device-mode destinations as scripts. Supply them as local code instead:

```ts
const analytics = createSegment({
  writeKey: "example-write-key",
  destinations: {
    "Example Action": (settings) => ({
      name: "Example Action",
      type: "destination",
      version: "1.0.0",
      isLoaded: () => true,
      load: () => Promise.resolve(),
      track(context) {
        sendToExample(settings.token, context.event);
        return context;
      },
    }),
  },
});
```

| Option | Replaces |
| --- | --- |
| `destinations` | Actions destinations, by name or creation name |
| `classicIntegrations` | Integration constructors from Analytics.js 1.0, by name |
| `middleware` | Source middleware that the account enables, by its name without `@segment/` |
| `plugins` | Your own plugins, registered before the first event |

The account settings still decide which of them run, and supply their options, tracking plan and destination filters. An enabled destination without local code logs a warning. Cloud-mode destinations need no code.

## Delivery

Each event is one request unless the account or `integrations["Segment.io"].deliveryStrategy` selects batching. Failed requests are retried with a growing delay and an `X-Retry-Count` header. A 429 response with `Retry-After` waits as long as it asks. Events that are still waiting when the page closes are saved and sent from the next page with the same write key. Batches are sent with `keepalive` when the page hides.

## Compatibility

The [parity cases](https://ownside.dev/docs/guides/verification) pin `@segment/analytics-next` 1.84.4 and its second-stage files. The 58 cases cover the event calls and their argument forms, storage options, batching, retries, rate limits, saved events, tracking plans, destination filters, both kinds of destinations, middleware, link and form helpers, metrics, Vimeo and YouTube. All traffic is intercepted, and the accounts are synthetic.

Known differences:

- No remote code runs. Destinations, classic integrations and account middleware need local code, as described above. A classic integration must be a constructor. A function with an `Integration` member is not supported.
- When a content security policy blocks the settings, the client reports it like the original but does not fall back to the script of Analytics.js 1.0. Allow `https://cdn.segment.com` in `connect-src` or pass `settings`.
- The client has no `_user`, `_group` and `_universalStorage`. Use `user()`, `group()` and `storage`. The page globals `analyticsWriteKey` and `AnalyticsNext` are not published.
- The `obfuscate` option has no effect, because it only changes the addresses of scripts.
- Helpers on `payload` in middleware exist for every event type. In the original, some exist only for one type.
- A `sample_event` filter with a path keeps every event for any share above zero. The original has the same defect.
- Segment's servers apply cloud-mode destinations, `hash_properties` and server-side filters. This package cannot reproduce or check them.
