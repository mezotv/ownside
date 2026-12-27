# @ownside/rudderstack

An experimental, independent implementation of the [RudderStack JavaScript SDK](https://www.rudderstack.com/docs/sources/event-streams/sdks/rudderstack-javascript-sdk/) v3. Bundle the ESM package with your application. The client downloads the source configuration from `https://api.rudderstack.com` as JSON, posts events to your data plane and loads no remote code.

## Use the event handler

Import `rudderstack` from `ownside` and add `rudderstack(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. All five standard events keep their names. The handler forwards page views. For custom events, include `shareWith: ["rudderstack"]` in the declaration.

## Typed client

```ts
import { createRudderStack } from "@ownside/rudderstack";

const analytics = createRudderStack({
  writeKey: "example-write-key",
  dataPlaneUrl: "https://data.example.com",
});
analytics.page("Docs", "Install");
analytics.identify("user-1", { plan: "pro" });
analytics.track("Order Completed", { revenue: 32.5 });
await analytics.flush();
```

- `track`, `page`, `identify`, `group` and `alias` accept the arguments of the original, including a callback that receives the event. Calls wait until the configuration arrives.
- `reset`, `setAnonymousId`, `startSession`, `endSession`, `setCustomContext`, `clearCustomContext`, `setAuthToken`, `addCustomIntegration`, `ready` and all `get` methods work like the original.
- `flush()` sends the open batch and waits for requests in progress. It does not wait for retries. `dispose()` removes listeners, timers and the page global.

Options include everything that `rudderanalytics.load` accepts, such as `integrations`, `storage`, `sessions`, `queueOptions`, `useBeacon`, `autoTrack`, `consentManagement`, `preConsent`, `useServerSideCookies`, `agentEvidence` and `sourceConfigurationOverride`. Set `configUrl` for a proxy. Pass `getSourceConfig` to skip the download.

## Existing snippets

Keep the snippet's queue and its calls, and remove the part that adds the script. Call the installer once. It reads the `load` call from the queue, runs the other calls and replaces `window.rudderanalytics`.

```ts
import { installRudderStack } from "@ownside/rudderstack";

const analytics = installRudderStack();
window.rudderanalytics.track("Signed Up");
analytics.dispose();
```

Options of the installer win over those of the `load` call. Without a `load` call and a `writeKey` option, the client waits until the page calls `load`. A second installation returns the current handle. The page also receives the events `RSA_Initialised` and `RSA_Ready` on `document`.

## Data and consent

- Consent defaults to granted. Pass `consent: false`, then call `analytics.consent(true)` after permission. While consent is denied, the package makes no request, writes no storage and drops events, including those that a snippet queued. Listeners, custom integrations, the custom context and `consent({ ... })` decisions stay for a later grant. The events of `trackConsent` and `sendPageEvent` are not repeated then, and a decision made while consent is denied sends none.
- Withdrawal stops integrations, cancels batches and retries, and deletes the stored identity, the session and the waiting events of this write key. Identify the user again after a later grant. Delivered events cannot be recalled. A refusal or `dispose()` also counts at once inside a callback, a listener or an integration: later calls, integrations and listeners do not run.
- Starting with `consent: false` means that the visitor has not decided yet: values from an earlier visit stay. An explicit `analytics.consent(false)` always deletes them, also when consent was never granted on this page. It removes cookies with and without a `Domain`. Waiting events need the write key, so without one they stay until the page calls `load`. Scripts cannot delete cookies that a server marks `HttpOnly`. `dispose()` keeps stored values.
- Consent belongs to one tab, and the package does not tell other tabs about a decision. Your site must call `analytics.consent(false)` in every open tab. Otherwise another tab keeps sending and stores the visitor again.
- `analytics.consent({ ... })` with a record is RudderStack's own consent call. It matters only with `consentManagement` and `preConsent`, which can store and send data before a decision, as configured. `window.rudderanalytics.consent` always has this meaning. Providers are `custom`, `oneTrust`, `ketch` and `iubenda`.
- The visitor, group and session stay in cookies as `rl_anonymous_id`, `rl_user_id`, `rl_trait`, `rl_group_id`, `rl_group_trait`, `rl_session`, `rl_auth_token`, `rl_page_init_referrer` and `rl_page_init_referring_domain`. The encoding hides these values but does not protect them. `storage` moves them elsewhere or turns them off.
- Waiting events stay in local storage under `rudder_<write key>` and `rudder_beacon_<write key>`. If local storage is full, they stay in session storage. A later page sends what an earlier one left behind.
- Every event carries the page address with its query, the referrer, title, user agent, locale, time zone, screen size and `utm_` parameters. `uaChTrackLevel` adds client hints. The page address can run calls through `ajs_uid`, `ajs_aid`, `ajs_event`, `ajs_trait_` and `ajs_prop_`.
- `agentEvidence` is off by default. It counts clicks, key presses and their timing, and describes the graphics processor. It never records keys, and it skips password and payment fields and everything inside `data-rudder-evidence="exclude"`.
- An account can ask for error reports. They go to `/rsaMetrics` on your data plane.

## Device-mode destinations

RudderStack loads an integration script for each device-mode destination. Supply those as local code, by the display name of the destination:

```ts
const analytics = createRudderStack({
  writeKey: "example-write-key",
  dataPlaneUrl: "https://data.example.com",
  deviceIntegrations: {
    Mixpanel: class {
      constructor(config) {
        this.token = config.token;
      }
      isReady() {
        return true;
      }
      track({ message }) {
        sendToMixpanel(this.token, message);
      }
    },
  },
});
```

An integration class that the page already publishes, such as `window.Mixpanel_RS.Mixpanel`, works too. A destination without local code logs a warning and receives no events. Cloud-mode destinations need no code. "Custom Device Mode" destinations use `addCustomIntegration`, as in the original.

The source configuration still decides which destinations run. The client applies consent rules, the `integrations` option, event filters, `sourceConfigurationOverride` and device-mode transformations on your data plane.

## Delivery

Each event is one request unless `queueOptions.batch` or `useBeacon` groups them. Network errors and the answers 429 and 5xx cause up to 30 retries with a growing delay. Other client errors drop the event. Open batches leave when the page hides. `Page Unloaded` needs `useBeacon` and `autoTrack.pageLifecycle`.

`useServerSideCookies` sends cookies to `/rsaRequest` on your own domain, which has to answer with `Set-Cookie`. If it does not, the client sets them itself.

## Compatibility

The [parity cases](https://ownside.dev/docs/guides/verification) pin version 3.37.1 of the modern CDN build and its plugins. The 83 cases cover the calls and their argument forms, sessions, storage types and migration, batches, retries, beacons, recovery of old queues, server-side cookies, all consent providers, pre-consent, device mode, overrides, event filters, transformations and error messages. All traffic is intercepted, and the accounts are synthetic.

Known differences:

- No remote code runs. Integrations need local code, as described above. `destSDKBaseURL` and `pluginsSDKBaseURL` are checked but have no other effect.
- One page serves one account. `getAnalyticsInstance` returns the same object for every key. The original creates more objects, but they share one state.
- `Rsa-Retry-Reason` always says `client-network`, whatever caused the retry. The original has the same defect.
- `RudderStackGlobals`, which holds internal state for RudderStack's debugging tools, is not published.
- Error reports have the original's format without its dump of internal state, and their stack traces name this package. The client reports its own failures. It does not watch for unhandled errors of the page, which the original only accepts from its own files.
- With `preConsent` and buffered delivery, `bufferDataPlaneEventsUntilReady` can release events before a decision in the original. Here they keep waiting.
- A later `consent({ ... })` call that refuses a category also stops events to the device-mode destinations of that category. The original checks consent only when destinations start. A destination that was refused at the start still needs a new page. A later call without consent IDs keeps the last decision, which the original forgets. The `integrations` option of `consent({ ... })` only decides which destinations start. It does not stop those that already run.
- Requests use `fetch` instead of `XMLHttpRequest`, with the same headers. Events can start earlier, because there are no plugins to download.
- RudderStack's servers apply cloud-mode destinations, tracking plans and transformations. This package cannot reproduce or check them.
