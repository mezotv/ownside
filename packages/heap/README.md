# @ownside/heap

An experimental, independent implementation of [Heap's web library](https://developers.heap.io/docs/web), version 5. It covers events, users, sessions, page views, snapshots, autocapture, transformers, adapters, cross-domain links, retries, and the links to Contentsquare, Auryc and LogRocket. Bundle the ESM package with your application. It loads no remote code.

## Use the event handler

Import `heap` from `ownside` and add `heap(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **measurement** consent. All five standard events keep their names. The handler forwards page views. Declared custom events are included.

## Typed client

Create the client after the visitor grants permission, or pass `consent: false` and grant it later. Creating a client adds nothing to `window.heap`.

```ts
import { createHeap } from "@ownside/heap";

const analytics = createHeap({ envId: "YOUR_ENVIRONMENT_ID" });
analytics.identify("user-1");
analytics.addUserProperties({ plan: "pro" });
analytics.track("Order Completed", { total: 42.5 });
await analytics.flush();
```

`analytics.client` has every method of `window.heap` under its documented name, such as `addEventProperties`, `setPath` and `getUserId`. It is undefined while consent is denied. Every option of `heap.init` can be passed next to `envId`.

Heap sends events in batches every few seconds. `flush()` sends waiting events now and resolves after the replies. `dispose()` removes every listener, timer and patched method. It keeps the visitor and unsent messages for the next visit.

## Existing snippets

Keep Heap's queue and your calls, and remove the loader of `heap_config.js`. Call the installer once.

```ts
import { installHeap } from "@ownside/heap";

const installation = installHeap({
  consent: true,
  serverConfig: {
    ingestServer: "https://c.us.heap-api.com",
    privacy: { disableTextCapture: false, enableSecureCookies: true },
    sdk: { domain: "https://cdn.us.heap-api.com", version: "5.3.20" },
  },
});
```

It takes over `window.heapReadyCb` and exposes `window.heap`. It uses a queued `init` call when there is one. Otherwise it reads `envId` and `clientConfig` from the snippet, or `envId` and `options` from the installer. With `consent: false` the queue waits. `installHeap` throws when Heap itself is already loaded.

`heap_config.js` holds the settings of your environment, but it is code, so this package never requests it. Copy the settings that differ from the default into `serverConfig`, or assign them to `window.heap.serverConfig`. The default matches an environment without changes in the US region. Set `ingestServer` for another region.

## Data and consent

- `consent: false` at the start means that the visitor has not agreed yet. Nothing is sent, stored or deleted.
- `consent(false)` stops all work and deletes the cookies, event properties, unsent messages, log level and the path of the previous page. It also deletes what earlier pages stored when Heap never started on this page, including cookies that a server set without a domain. Without a known environment ID it covers every environment. `dispose()` keeps the data.
- Consent applies to one tab. Call `consent(false)` in every open tab of the site, because a tab that does not hear of the withdrawal keeps sending and can store the visitor again.
- A client that the page kept, such as a copy of `window.heap`, stores and sends nothing after a withdrawal. A new grant creates a new user. Messages that were already delivered stay with Heap.
- Heap's own controls also work: `stopTracking(true)` for the current page, and the `_cs_optout` cookie or URL parameter.
- The library keeps the user, identity and session in `_hp5_meta.<envId>`, the time of the last event in `_hp5_let.<envId>` and event properties in `_hp5_event_props.<envId>`. The cookies last 13 months and belong to the whole site. Use `restrictCookiesToSubdomain`, `compressCookies`, `metadataStorage` and `eventPropertiesStorage` to change this. Unsent messages wait in web storage for up to seven days.
- Page views are on by default, as in the original. Turn them off with `disablePageviewAutocapture: true`. They contain the title, the referrer and the complete address. Sign-in tokens in the address are replaced.
- Reports about the library itself are off in the typed client and on in the installer, as in the original. Set `telemetry` to change this.

## Optional features

| Option | Purpose |
| --- | --- |
| `autocapture` | Report clicks, changes and submitted forms with the text and attributes around them. Off by default. `{ within: "#shop" }` limits it to a part of the page, and `true` covers the whole page. |
| `customEvents`, `disableInteractionEvents` | Add or remove DOM events that autocapture reports. |
| `disableTextCapture` | Leave out the text of elements. |
| `serverConfig.snapshots` | Add values from the page to events. Selectors work as in Heap. |
| `supportedDomains` | Add the visitor to links that lead to your other sites. Needs `autocapture`. |
| `serverConfig.integrations`, `addAdapter` | Run your own functions when Heap starts, and hold messages back until they finish. |
| `addTransformerFn` | Change or drop messages before they are sent. |
| `serverConfig.csSettings` | Exchange sessions and privacy rules with a Contentsquare tag on the same page. |
| `classicSDKCompatibility` | Keep the cookies of version 4 up to date. |

Autocapture never sends the value of a field. The attributes `heap-ignore`, `data-heap-redact-text` and `data-heap-redact-attributes` hide parts of the page, as in the original.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin release 5.3.20. The fixtures are recordings of the original with all traffic intercepted. The cases cover decoded request bodies, cookies, stored values, queue order, callbacks and the commands to Contentsquare. Most run Heap's timers five times faster.

Differences from the original:

- Autocapture is off unless you ask for it, also in `installHeap`. The original reports every interaction on the page. Collecting text and attributes from the whole page must be your choice, so set `autocapture: true` to get the original's behavior.
- The original stops a click on a link or a submitted form, sends its events and repeats the action after 300 milliseconds. This package sends them with `keepalive` and leaves the browser alone. In both, messages that were sent this way can arrive a second time on the next page.
- Events that are sent before Heap knows the first user are lost in the original. Here they wait.
- Calls before `init` throw in the original, for example `track` and `getUserId`. Here they wait or return `null`.
- The original does nothing when `window.heap.appid` exists before it loads, as some snippets for consent tools set it. This package starts.
- A cookie with event properties that cannot be read is ignored. The original turns its text into one property for each character.
- `addTransformer` accepts an object without `transformAndRelay`. The original raises an error for it.
- Unsent messages leave out empty members and cookies order their members differently. The original can read both.
- What a visitor types into a `contenteditable` element is left out of the text of events, and a snapshot sends a mask instead of the value of a password field. The original can send both.
- After `stopTracking`, no failed request is repeated. The original sends such requests again, also after `stopTracking(true)`. Without `true`, unsent messages wait for the next visit.
- A snapshot sends a mask instead of the value of a field that holds a CSRF token or a similar token of the site. The original sends the value.
- Sign-in tokens are also removed from addresses when the name of the parameter is percent-encoded, such as `access%5Ftoken`, and when an encoded address inside a parameter writes `%3d` or has a token with `=` in it. The original can send these.
- `dispose()` restores `history` and `attachShadow`. `consent`, `flush()` on the installation, and `dispose()` do not exist in the original.
- The texts of log messages differ, and messages about each step are not written.
- One exception that Heap makes for Contentsquare's own website is left out.

As in the original, `startTracking` and `addAccountProperties` exist in the snippet but do nothing. Event properties with short names that Heap uses in its cookies, such as `r`, come back under the long name.

Not included, because they exist only as code or on Heap's servers:

- The visual labeler, a remote application that Heap's own site starts in the page.
- JavaScript text in snapshots. Pass functions in the `j` and `st` members instead.
- Code of integrations in `heap_config.js`. Pass functions in `serverConfig.integrations`.
- Session replay. Heap loads it from Contentsquare or Auryc as a separate script. This package links events to a recording that such a script makes.
- Decisions of the service, such as defined events and access rules.
