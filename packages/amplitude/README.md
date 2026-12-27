# @ownside/amplitude

An experimental, independent implementation of [Amplitude's Browser SDK](https://amplitude.com/docs/sdks/analytics/browser/browser-sdk-2). It covers events, users, groups, revenue, sessions, attribution, plugins, retries, autocapture, frustration signals, network and performance tracking, and the event bridge for Amplitude's other libraries. Bundle the ESM package with your application. It loads no remote code.

## Use the event handler

Import `amplitude` from `ownside` and add `amplitude(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **measurement** consent. All five standard events keep their names. The handler forwards page views. Declared custom events are included.

Set `capture.webVitals` to `true` on the handler. Amplitude groups shared readings into its Web Vitals event when the page is hidden. Other summaries use their event names.

## Typed client

Create the client after the visitor grants permission, or pass `consent: false` and grant it later. Creating a client adds nothing to `window.amplitude`.

```ts
import { createAmplitude, Identify } from "@ownside/amplitude";

const analytics = createAmplitude({ apiKey: "YOUR_API_KEY" });
analytics.setUserId("user-1");
analytics.identify(new Identify().set("plan", "pro"));
analytics.track("Order Completed", { revenue: 42.5 });
await analytics.flush();
```

`analytics.client` has every method of the SDK under its documented name, such as `setGroup`, `groupIdentify`, `revenue`, `add`, `setSessionId` and `setTransport`. These methods return an object with a `promise`, as Amplitude's do. `client` is undefined while consent is denied. Every option of `amplitude.init` can be passed next to the key.

`flush()` sends waiting events and resolves after the replies. As in the original, events that fail in a flush of your own are not sent again. Scheduled sends try again up to `flushMaxRetries` times. `dispose()` removes every listener, timer, observer and patched method. It keeps the visitor and unsent events for the next visit.

## Existing snippets

Keep Amplitude's queue and your `amplitude.init` calls, and remove the script loader. Call the installer once.

```ts
import { installAmplitude } from "@ownside/amplitude";

const installation = installAmplitude({
  consent: true,
  defaults: { serverZone: "EU" },
});
```

It takes over the queue in `window.amplitude`, runs it in order and exposes the main instance, `createInstance`, `Identify`, `Revenue`, `Types` and `trackVideo`. Named instances from the snippet run too. It creates the queue itself on a page without a snippet. `defaults` applies to every instance, and the options of the page win. With `consent: false` the queue waits. `installAmplitude` throws when Amplitude itself is already loaded.

The installer keeps Amplitude's own default of fetching the settings of the project. The typed client only does this with `fetchRemoteConfig: true`.

## Data and consent

- `consent: false` at the start means that the visitor has not agreed yet. Nothing is sent, stored or deleted.
- `consent(false)` stops all work and deletes the `AMP_*` cookies, unsent events, stored settings and diagnostics, also while Amplitude is still starting. When Amplitude never started on this page, it deletes what earlier pages stored for the typed client's key or for the `init` calls in the queue. `dispose()` keeps the data.
- A refusal covers earlier pages with other settings: it clears local storage, session storage and the cookies on the page's host, its parent domains and the configured `cookieOptions.domain`.
- Consent applies to one tab. Call `consent(false)` in every open tab of the site, because a tab that does not hear of the withdrawal keeps sending and can store the visitor again.
- Withdrawal covers clients that the page makes with `AmplitudeBrowser`, and a client that the page kept stores and sends nothing more. A new grant repeats `init` with a new device ID. Events that were already delivered stay with Amplitude.
- Amplitude's own control also works: `optOut` and `setOptOut`. It stops events but keeps the cookie, as in the original.
- The SDK keeps the device, user and session in the `AMP_<key>` cookie, and the campaign in `AMP_MKTG_<key>`. Set `identityStorage` to use another place or `"none"`. Unsent events wait in localStorage. Set `storageProvider` to change this.
- As in the original, a link can set the device and the session with `ampDeviceId`, `deviceId` and `ampSessionId`. It can change nothing else.
- Page views, sessions, attribution, form interactions, file downloads and page addresses are on by default, as in the original. Turn them off with `autocapture: false` or one by one.
- Events contain the complete page address and referrer, including the query. Use `customEnrichment` or a plugin to change or drop events before they are sent.
- `trackingOptions` leaves out the IP address, language or platform. `serverUrl` can point at your own proxy.

## Optional features

Each of these is off by default. `autocapture: true` turns on element, frustration, network and web vitals tracking for the whole page, so name the features and limit their scope instead. The settings of your project can also turn them on when `fetchRemoteConfig` is true.

```ts
createAmplitude({
  apiKey: "YOUR_API_KEY",
  autocapture: {
    elementInteractions: { cssSelectorAllowlist: ["#shop a", "#shop button"] },
    frustrationInteractions: { errorClicks: true },
    networkTracking: { captureRules: [{ hosts: ["api.example.com"] }] },
  },
});
```

| Option | Purpose |
| --- | --- |
| `elementInteractions` | Report clicks, changes and the elements that a visitor saw. Limit it with `cssSelectorAllowlist`, `pageUrlAllowlist` and `pageUrlExcludelist`. Hide text with `maskTextRegex` or the `data-amp-mask` attribute. |
| `elementInteractions.pageActions` | Send your own events when a labeled click or change happens. |
| `frustrationInteractions` | Report rage clicks, dead clicks, clicks that cause an error and thrashed cursors. |
| `networkTracking` | Report failed requests. Headers and parts of JSON bodies need an explicit list. |
| `performanceTracking` | Report tasks that block the page. |
| `webVitals` | Report loading and responsiveness once, when the page is first hidden. |
| `customEnrichment` | Change or drop each event with your own function. |
| `trackVideo` | Report when a video or an embedded player starts and stops. |

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin release 2.44.4. The fixtures are recordings of the original with all traffic intercepted. The cases cover requests, cookies, stored values, queue order, results of promises and logger calls.

Differences from the original:

- `customEnrichment` takes a function. The original only runs JavaScript text that is stored in the settings of the project, and ignores functions.
- Diagnostics open their database only when the page is sampled. The original opens it on every page and sends old data even with `enableDiagnostics: false`. They also leave out the call stack that the original adds to some records, and do not record uncaught errors of the SDK. Sampling is random instead of derived from the clock.
- `diagnosticsSampleRate` works as an option of the typed client. The original ignores it in `init`.
- A destination plugin that throws synchronously settles the event with code 0. The original raises an uncaught page error.
- The texts of log messages differ, and messages about each step of the event pipeline are not written.
- `pageUrlAllowlist` and `pageUrlExcludelist` of `elementInteractions` also apply to the report of what a visitor saw. The original applies them only to clicks and changes. `shouldTrackEventResolver` decides about clicks and changes only, as in the original.
- After navigation to a page that these lists leave out, a report about the page before it names that page, and errors and pointer movements on the other page do not count. In browsers without the Navigation API, the report of what a visitor saw names the page where it was seen. The original names the next page.
- The text of an editable element (`contenteditable`) is reported as `*****`, also when the visitor clicks in the element itself. The original masks it only inside another element.
- Every card number in a text is masked. The original masks the first one.
- Page actions do not read the `value` attribute of fields, and they respect `data-amp-mask` and `data-amp-mask-attributes`. The original reads any attribute that the project names.
- Reply bodies are copied only when a capture rule asks for them. A body over 1 MB is left out. The original copies every reply and has no limit.
- An answer of the event server over 1 MB counts with its status alone, and a remote configuration over 5 MB is not used.
- A form field named like a DOM member, such as `getAttribute`, does not stop the reports of its form.
- `consent`, `flush()` on the installation, and `dispose()` do not exist in the original.

Not included, because they exist only as code or on Amplitude's servers:

- JavaScript text in `customEnrichment` and other code stored in a project.
- Amplitude's visual tagging selector and its background capture, a remote application that the original loads when Amplitude opens the page.
- Session replay, experiments, guides and surveys. They are separate Amplitude scripts and not part of this release file. They can use the event bridge that this package creates.
- Decisions of the service, such as geolocation, quotas and sampling settings.
