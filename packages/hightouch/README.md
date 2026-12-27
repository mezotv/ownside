# @ownside/hightouch

An experimental, independent implementation of the [Hightouch Events browser SDK](https://hightouch.com/docs/events/sdks/browser). Bundle the ESM package with your application. The client posts events to `https://us-east-1.hightouch-events.com/v1` and loads no remote code. The account settings are built in, as in the original, so nothing is downloaded.

## Use the event handler

Import `hightouch` from `ownside` and add `hightouch(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. All five standard events keep their names. The handler forwards page views. For custom events, include `shareWith: ["hightouch"]` in the declaration.

## Typed client

```ts
import { createHightouch } from "@ownside/hightouch";

const events = createHightouch({ writeKey: "example-write-key" });
await events.page("Docs", "Install");
await events.identify("user-1", { plan: "pro" });
await events.track("Order Completed", { revenue: 32.5 });
await events.flush();
```

- `track`, `page`, `screen`, `identify`, `group` and `alias` accept the arguments of the original and resolve with the event context once the event was handled.
- `reset`, `setAnonymousId`, `ready`, `on`, `register`, `deregister`, `addSourceMiddleware` and `addDestinationMiddleware` also work before the client is ready.
- `events.client` holds the full client once it is ready. Use it for `startSession`, `endSession`, `getSessionId`, `user()`, `group()`, `trackLink`, `trackForm`, `off`, `once`, `debug` and `queryString`.
- `flush()` waits for queued events and sends open batches. `dispose()` removes listeners, timers and the page global.

Options include everything that `htevents.load` accepts, such as `apiHost`, `protocol`, `batching`, `integrations`, `storage`, `cookie`, `user`, `group`, `plan`, `retryQueue`, `initialPageview`, `disableClientPersistence`, `httpCookieServiceOptions`, `highEntropyValuesClientHints`, `updateCDNSettings`, `destinations` and `plugins`. Pass `settings` to replace the built-in account settings.

## Existing snippets

Keep the snippet's stub and its calls, and remove the part that adds the script. Call the installer once. It reads the write key and options from the stub, drains the queue and replaces `window.htevents`.

```ts
import { installHightouch } from "@ownside/hightouch";

const events = installHightouch({ writeKey: "example-write-key" });
window.htevents.track("Signed Up");
events.dispose();
```

Set `globalAnalyticsKey` when the snippet uses another name. A second call returns the current handle. `installHightouch` throws when neither the options nor the stub contain a write key. It sends a page view only when the snippet queues `page()` or you set `initialPageview`.

## Data and consent

- Consent defaults to granted. Pass `consent: false`, then call `events.consent(true)` after permission. While consent is denied, the package makes no request, writes no storage and drops events, including those that a snippet queued.
- Withdrawal resets the user, the group and the session, cancels batches and retries, and deletes saved events of this write key. It also works before the client is ready. A client that the page kept works on after withdrawal, but it sends nothing and holds its values in memory. With `httpCookieServiceOptions` it calls `clearUrl` once, also when consent was never granted on this page. With `facebook-params` it deletes `_fbc` and `_fbp`, which a Meta pixel on the page shares. Identify the user again after a later grant. Delivered events cannot be recalled.
- Starting with `consent: false` means that the visitor has not decided yet: values from an earlier visit stay. An explicit `events.consent(false)` always deletes them, also when consent was never granted on this page. It removes cookies with and without a `Domain`. Scripts cannot delete cookies that a server marks `HttpOnly`. `dispose()` keeps stored values.
- Consent belongs to one tab, and the package does not tell other tabs about a decision. Your site must call `events.consent(false)` in every open tab. Otherwise another tab keeps sending and stores the visitor again.
- Identifiers and traits stay in cookies and local storage under names that start with `htjs_`. A visitor whom Analytics.js, RudderStack or an older Hightouch version already knows keeps the anonymous ID. As in the original, the adopted entry is also copied to a cookie under its own name. Withdrawal deletes the entry of an older Hightouch version. It leaves those of Analytics.js and RudderStack and their copies in place, because the other tool may still use them, so a new grant can adopt the same ID again. Set `disableClientPersistence` to keep everything in memory.
- Events carry a session number. A session ends after 30 minutes without events, or when you call `endSession`. Change this with `user.sessions`, which takes `autoTrack`, `timeout` and `enrich`.
- Every event carries the page address with its query, the referrer, title, user agent, client hints, locale, time zone and `utm_` parameters. The page address can run calls through `ajs_uid`, `ajs_aid`, `ajs_event`, `ajs_trait_` and `ajs_prop_`. Set `useQueryString: false` to ignore them.
- The plugin `"facebook-params"` writes the cookies `_fbc` and `_fbp` for 90 days and adds them to every event. It is off by default.

## Destinations

```ts
import * as braze from "@braze/web-sdk";
import { createHightouch } from "@ownside/hightouch";

const events = createHightouch({
  writeKey: "example-write-key",
  destinations: {
    Braze: { apiKey: "example-key", baseUrl: "sdk.example.com", sdk: braze },
    gtag: { measurementId: "G-EXAMPLE" },
  },
  plugins: ["facebook-params"],
});
```

`gtag` and `Google Tag Manager` forward events to tags that the page already has. Braze needs the page's own SDK through `sdk`, or an initialized one through `instance`, as in the original.

| Option | Replaces |
| --- | --- |
| `plugins` | Your own plugins. A function with a `pluginName` builds the account destination of that name |
| `classicIntegrations` | Integration constructors from Analytics.js 1.0, by name |
| `middleware` | Source middleware that the account settings enable, by name |

## Delivery

Each event is one request unless you set `batching` or a `deliveryStrategy`. A batch leaves with ten events or after one second. Network failures and the statuses 408, 429 and 5xx are retried with a growing delay. Events that are still waiting when the page closes are saved and sent from the next page with the same write key. Batches are sent with `keepalive` when the page hides, in parts of at most 64 KiB.

## Compatibility

The [parity cases](https://ownside.dev/docs/guides/verification) pin version 1.8.0 and its second-stage files. The 75 cases cover the event calls, storage, adopted identifiers, sessions, the cookie service, batching, retries, saved events, plans, filters, middleware, Braze, Google tags, Meta parameters, link and form helpers, Vimeo and YouTube. All traffic is intercepted, and the accounts are synthetic. Unit tests cover the native bridges of Meta's apps, which a desktop browser does not have.

Known differences:

- No remote code runs. Account destinations, classic integrations and account middleware are account-authored scripts and need local code, as described above.
- A long numeric ID keeps every digit. The original rounds it.
- `addDestinationMiddleware("*")` applies to every destination. It has no effect in the original.
- The video helpers send through this client. The original calls `window.analytics.track`, which fails on pages without that global.
- The session methods exist on the client, not on `user()`.
- The client has no `_user`, `_group` and `_universalStorage`. Use `user()`, `group()` and `storage`.
- `window.HtEvents`, an internal copy of the client class, and `analyticsWriteKey` are not published. The polyfill for Internet Explorer is not included.
- The `obfuscate` option has no effect, because it only changes the addresses of scripts.
- Hightouch's servers apply event contracts, `hash_properties` and server-side destinations. This package cannot reproduce or check them.
