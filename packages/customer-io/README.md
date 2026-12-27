# @ownside/customer-io

An experimental, independent implementation of the [Customer.io JavaScript source](https://docs.customer.io/integrations/data-in/connections/javascript/js-source/). Bundle the ESM package with your application. The client downloads the account settings from `https://cdp.customer.io` as JSON, posts events to `https://cdp.customer.io/v1` and loads no remote code into your page. In-app messages, the inbox and web push are included.

## Use the event handler

Import `customerIo` from `ownside` and add `customerIo(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. All five standard events keep their names. The handler forwards page views. For custom events, include `shareWith: ["customer-io"]` in the declaration.

Review connected destinations before you start the client. Ownside disables the initial automatic page view.

## Typed client

```ts
import { createCustomerIo } from "@ownside/customer-io";

const analytics = createCustomerIo({ writeKey: "example-write-key" });
await analytics.identify("user-1", { plan: "pro" });
await analytics.page("Docs", "Install");
await analytics.track("Order Completed", { revenue: 32.5 });
await analytics.flush();
```

- `track`, `page`, `screen`, `identify`, `group` and `alias` accept the arguments of the original and resolve with the event context once the event was handled.
- `reset`, `setAnonymousId`, `setUserJwt`, `ready`, `on`, `register`, `deregister`, `addSourceMiddleware` and `addDestinationMiddleware` also work before the settings arrive.
- `analytics.client` holds the full client once it is ready. Use it for `embed`, `webPush`, `user()`, `group()`, `trackLink`, `trackForm`, `off`, `once` and `debug`.
- `flush()` waits for queued events and sends open batches. `dispose()` removes listeners, timers, messages and the page global.

Set `region: "eu"` for an account in Europe. It selects the `cdp-eu.customer.io` hosts unless you name others. Options include everything that `cioanalytics.load` accepts, such as `integrations`, `cookie`, `user`, `group`, `plan`, `retryQueue`, `useQueryString`, `initialPageview`, `disableClientPersistence` and `updateCDNSettings`. Set `cdnURL` for a proxy. Pass `settings` to skip the download.

## Existing snippets

Keep the snippet's stub and its calls, and remove the part that adds the script. Call the installer once. It reads the write key and options from the stub, drains the queue and replaces `window.cioanalytics`.

```ts
import { installCustomerIo } from "@ownside/customer-io";

const analytics = installCustomerIo({ writeKey: "example-write-key" });
window.cioanalytics.track("Signed Up");
analytics.dispose();
```

Set `globalKey` when the snippet uses another name. A second call returns the current handle. `installCustomerIo` throws when neither the options nor the stub contain a write key.

## In-app messages

Messages start when the account enables them, or when you set the plugin yourself:

```ts
const analytics = createCustomerIo({
  writeKey: "example-write-key",
  integrations: {
    "Customer.io In-App Plugin": {
      siteId: "example-site-id",
      events: ({ detail, type }) => console.log(type, detail.messageId),
    },
  },
});
```

- Modals, overlays, tooltips, inline messages, embedded messages, multi-step messages, broadcasts, snoozing, page rules, priorities, color schemes and anonymous messages are supported. So are the preview bar and the debug overlay.
- Customer.io's hosted page draws each message inside an `iframe` from `https://renderer.gist.build`. That page runs its own code in its own origin. Your page only exchanges data with it. Allow the host in `frame-src`, or turn the plugin off with `enabled: false`.
- `endpoints` names your own proxies for the queue, the live stream and the renderer.
- `setUserJwt(token)` proves who the visitor is. `reset()` forgets the token.
- Without browser storage, in-app messages stay off.

Read the inbox once the client is ready:

```ts
await analytics.ready();
const inbox = analytics.inbox("news");
const [message] = await inbox.messages();
await message?.markOpened();
const stop = inbox.onUpdates((messages) => console.log(messages.length));
```

## Web push

Serve a worker from your own site. The worker entry is a separate export:

```ts
import { installCustomerIoWorker } from "@ownside/customer-io/worker";

declare const self: ServiceWorkerGlobalScope;

installCustomerIoWorker(self);
```

Bundle it as `/cio-webpush-sw.js`, or set `serviceWorkerUrl`. Then subscribe after a click of the visitor:

```ts
const analytics = createCustomerIo({
  writeKey: "example-write-key",
  integrations: {
    "Customer.io Web Push Plugin": { vapidPublicKey: "example-public-key" },
  },
});
await analytics.ready();
await analytics.client?.webPush?.subscribe();
```

`webPush` also offers `unsubscribe`, `subscription`, `requestPermission` and `onClick`. In a worker that you already have, pass `{ lifecycle: false }` to keep your own install and activate steps. The client always registers the worker with `runtime=off`, because Customer.io's own worker file otherwise loads code from its servers.

## Data and consent

- Consent defaults to granted. Pass `consent: false`, then call `analytics.consent(true)` after permission. While consent is denied, the package makes no request, writes no storage and drops events, including those that a snippet queued.
- Withdrawal resets the user and the group, removes messages from the page, cancels batches and retries, and deletes saved events, message data and the device record. The path of the push worker stays in `cio-webpush:worker:…`, because it says nothing about the visitor and a later grant needs it to find the subscription. Withdrawal also works before the settings arrive. A client that the page kept works on after withdrawal, but it sends nothing and holds its values in memory. Identify the user again after a later grant. Delivered events cannot be recalled.
- Starting with `consent: false` means that the visitor has not decided yet: values from an earlier visit stay. An explicit `analytics.consent(false)` always deletes them, also when consent was never granted on this page. It removes cookies with and without a `Domain`. Scripts cannot delete cookies that a server marks `HttpOnly`. `dispose()` keeps stored values.
- Consent belongs to one tab, and the package does not tell other tabs about a decision. Your site must call `analytics.consent(false)` in every open tab. Otherwise another tab keeps sending and stores the visitor again.
- Withdrawal does not end a push subscription, which is a permission of the browser. Call `webPush.unsubscribe()` first to stop notifications and remove the device from Customer.io. The worker reports deliveries and clicks as long as notifications arrive.
- Identifiers and traits stay in cookies and local storage as `ajs_anonymous_id`, `ajs_user_id`, `ajs_user_traits`, `ajs_group_id` and `ajs_group_properties`. In-app messages use names that start with `gist.`, and web push uses `cio-webpush:`. `disableClientPersistence` keeps identifiers and events in memory. Customer.io's hosted forms always use it, as in the original.
- Every event carries the page address with its query, the referrer, title, user agent, locale and `utm_` parameters. The page address can run calls through `ajs_uid`, `ajs_aid`, `ajs_event`, `ajs_trait_` and `ajs_prop_`. Set `useQueryString: false` to ignore them.
- The client sends a sample of its own counters to `https://cdp.customer.io/v1/m`, as the account settings ask.

## Destinations and account code

| Option | Replaces |
| --- | --- |
| `destinations` | Actions destinations, by name or creation name |
| `classicIntegrations` | Integration constructors from Analytics.js 1.0, by name |
| `middleware` | Source middleware that the account enables, by name |
| `plugins` | Your own plugins, registered before the first event |

The account settings decide which of them run. An enabled destination without local code logs a warning. Destinations that run on Customer.io's servers need no code.

## Compatibility

The [parity cases](https://ownside.dev/docs/guides/verification) pin `@customerio/cdp-analytics-browser` 0.11.1 with its in-app and web push code. The 102 cases cover the event calls, storage, batching, retries, saved events, plans, filters, middleware, link and form helpers, metrics, videos, every kind of in-app message, the inbox, embeds, the live stream, preview, debugging and web push with a simulated browser push service. All traffic is intercepted, the accounts are synthetic, and a small test page stands in for the message renderer. Unit tests cover the hosts in Europe, consent and the worker.

Known differences:

- No remote code runs. Destinations, classic integrations and account middleware are account-authored scripts and need local code, as described above.
- The inbox panel, the preview bar and the debug overlay have their own markup and wording.
- `jist-template` in an inbox template is a plain element, not a registered custom element.
- A numeric user ID above 2^53 that is only in a cookie keeps its exact digits. The original rounds it.
- The client has no `_user`, `_group` and `_universalStorage`. Use `user()`, `group()` and `storage`. The page globals `analyticsWriteKey` and `AnalyticsNext` are not published.
- A preview ID from the page address is encoded before it becomes part of a request path. The original inserts it as it is.
- If consent ends while the browser asks for permission or subscribes, `webPush.subscribe()` rejects with an `AbortError` and cancels a subscription that was just made.
- The `storage` option has no effect, as in the original.
- A `sample_event` filter with a path drops almost every event for any share below one. The original has the same defect.
- The design of a message is drawn by Customer.io's page. This package cannot reproduce or check it, nor server-side destinations, segments, campaigns and `hash_properties`.
