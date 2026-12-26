# @ownside/analytics-js

The event model that Analytics.js providers share: calls and their arguments, identity, storage, plugins, middleware, retries, tracking plans, routing rules and settings. Provider packages such as [`@ownside/segment`](https://ownside.dev/docs/integrations/segment) add their own endpoints, storage names and account settings. Use a provider package unless you are building another one. This package sends no events by itself and loads no remote code.

## Building a provider

Describe the differences in a `ClientProfile`, then load the account in a `BrowserSetup`.

```ts
import { createBrowserClient } from "@ownside/analytics-js/browser";
import { runAll } from "@ownside/analytics-js/buffer";
import { AnalyticsClient } from "@ownside/analytics-js/client";
import { replay } from "@ownside/analytics-js/loader";

const client = createBrowserClient({
  writeKey: "key",
  async load({ buffer, ready, signal }) {
    const analytics = new AnalyticsClient({
      account: {},
      options: {},
      profile,
      signal,
      writeKey: "key",
    });
    await analytics.register(destination);
    await runAll(analytics, buffer.take("register"));
    await runAll(analytics, buffer.take("addSourceMiddleware"));
    analytics.initialized = true;
    replay(analytics, buffer);
    ready(analytics);
  },
});
await client.track("Order Completed", { revenue: 32.5 });
```

Run the waiting `register` and `addSourceMiddleware` calls before `ready`, as above. `replay` runs its calls in later tasks, so an event sent straight after `ready` would miss plugins and middleware that were left to it.

`installBrowserClient` does the same for a page global. It drains the snippet's queue, replaces the global once the client is ready and returns the current handle when it runs again.

| Module | Purpose |
| --- | --- |
| `browser`, `buffer`, `loader` | The handle, the queue of early calls and the account settings |
| `client`, `arguments`, `events`, `context` | Public methods, argument rules and the event record |
| `identity`, `stores` | User, group and anonymous identifiers in cookies, local storage or memory |
| `pipeline`, `plugin`, `middleware` | Plugin order, delivery and source or destination middleware |
| `retry-queue`, `redelivery` | Backoff and events that survive a page change |
| `destination`, `classic`, `facade` | Device-mode destinations and integrations from the first version |
| `plan`, `routing`, `glob` | Tracking plans and destination filters |
| `enrichment`, `payload`, `metrics` | Browser context, the request body and the client's own counters |
| `passphrase-cipher` | `encryptText` and `decryptText` for identifiers that older libraries encrypted |
| `links`, `query`, `videos` | Link and form helpers, `ajs_` parameters, Vimeo and YouTube players |

Some providers need more than a profile:

| Option | Effect |
| --- | --- |
| `queuePrefix` in `ClientProfile`, `AccountRules` and `BrowserSetup` | Start of the names of saved queues. It defaults to the write key. Use the same value in all three |
| `untypedMetrics` in `AccountRules` | Leaves the kind of integration out of the counters |
| `replaces` in `BrowserSetup` | Names methods that drop the waiting calls of another method |
| `forget` in `BrowserSetup` | Deletes the provider's own storage on every `consent(false)`. Use `forgetIdentity` and `forgetCookie` from `forget`, which remove cookies with and without a `Domain` |

`handle.invoke(name, ...values)` calls a method that only the provider's client has. It waits for the client like the other calls.

## Consent and disposal

- Consent defaults to granted. While it is denied, the handle drops events, including those that a snippet queued, and loads no settings.
- Withdrawal resets the user and the group, cancels pending work, settles every call that has no result yet with `undefined`, ends a waiting `flush()`, deletes the saved queues of that write key and puts the old page global back. Events that were already delivered cannot be recalled.
- After a withdrawal or `dispose()`, no plugin, destination or classic integration is loaded or called, also when an event was already waiting in slow middleware or for a slow vendor. A request that a vendor already started cannot be stopped.
- Starting with `consent: false` deletes nothing. An explicit `consent(false)` always runs `forget`, also when consent was never granted on this page.
- Consent belongs to one tab. The site must call `consent(false)` in every open tab.
- Listeners, plugins and middleware that were added through the handle are added again after a later grant, except those that you removed with `deregister` or with the function that `on` returns. Identify the user again yourself.
- When `load` fails before it calls `ready`, waiting calls settle and later calls are dropped. When it fails after `ready`, the error is logged and the client stays in use. Call `consent(false)` and then `consent(true)` to try again. The withdrawal also deletes the stored identity.
- `dispose()` also removes listeners, timers and the page global. It keeps stored identifiers.

## Account settings

- Settings are data. `createAccountPlugins` combines them with the local code in `AccountCode`: `destinations`, `classicIntegrations`, `middleware` and `plugins`. A destination that the account enables without local code logs a warning and is skipped.
- The account's tracking plan applies when the account has more than one integration or the page supplies classic ones. Otherwise `options.plan` applies.
- Destination filters support every matcher and transformer of the original. `hash_properties` does nothing in the browser, because only the servers hash. A `sample_event` rule with a path keeps every event for any share above zero. This matches the original, whose scaling step loses the hash.

## Differences from Analytics.js

- A classic integration must be a constructor. The wrapper form, a function with an `Integration` member, is not supported.
- `Facade` offers every helper for every event type. In the original, each type has only some of them, so do not use the presence of a helper to detect the type. Call `type()` instead.
- `next(null)` in source middleware drops the event, as it does in destination middleware. The original sends the event unchanged.
- `payload.obj` in middleware is a copy of the event. Pass the payload to `next` to keep a change.
- A tracking plan cannot turn on a destination that the call or the page turned off. In the original, the plan wins.

The parity cases of each provider package record the behavior of the original script.
