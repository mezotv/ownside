# @ownside/mixpanel

An experimental, independent implementation of the [Mixpanel JavaScript SDK](https://docs.mixpanel.com/docs/tracking-methods/sdks/javascript). It covers events, people, groups, batching, consent, autocapture, feature flags, experiments, heatmaps and session replay. Bundle the ESM package with your application. It loads no remote code: the recorder and the targeting rules, which Mixpanel downloads when they are needed, are part of the package.

## Use the event handler

Import `mixpanel` from `ownside` and add `mixpanel(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **measurement** consent. All five standard events keep their names. The handler forwards page views. Declared custom events are included.

Set `capture.webVitals` to `true` on the handler. Mixpanel receives shared Web Vitals and timing summaries as named events.

## Typed client

Create the client after the visitor grants permission, or pass `consent: false` and grant it later. Creating a client adds nothing to `window`.

```ts
import { createMixpanel } from "@ownside/mixpanel";

const analytics = createMixpanel({ token: "YOUR_PROJECT_TOKEN" });
analytics.identify("user-1");
analytics.register({ plan: "pro" });
analytics.track("Order Completed", { revenue: 42.5 });
await analytics.flush();
```

`analytics.client` has every method of the SDK under its documented name, such as `people.set`, `get_group`, `flags.get_variant`, `opt_out_tracking` and `start_session_recording`. It is undefined while consent is denied. Every option of `mixpanel.init` can be passed next to the token. Pass a `name` to keep two projects on a page apart.

`flush()` sends waiting batches and resolves after the replies. `dispose()` removes every listener, timer, observer and patched method. It keeps stored properties and waiting events for the next visit.

## Existing snippets

Keep Mixpanel's queue and your `mixpanel.init` calls, and remove the script loader. Call the installer once.

```ts
import { installMixpanel } from "@ownside/mixpanel";

const installation = installMixpanel({
  consent: true,
  defaults: { persistence: "localStorage" },
});
```

It takes over the queue in `window.mixpanel`, runs it in Mixpanel's order (aliases, then other calls, then events) and exposes the main instance and every named one. It creates the queue itself on a page without a snippet. `defaults` applies to every instance, and the options of the page win. With `consent: false` the queue waits. After loading, `mixpanel.push(["track", "Signed Up"])` runs a call and `mixpanel.push(function () { ... })` runs a function, as in the original. `installMixpanel` throws when Mixpanel itself is already loaded.

## Data and consent

- `consent: false` means that the visitor has not decided: nothing is sent, stored or deleted, and a later grant continues with the stored visitor. `consent(false)` stops all work and deletes the cookies, stored properties, waiting batches, opt-out choice, feature flags and unsent recordings of the instance, also when consent was never granted on this page. `installMixpanel` does this for every instance that the page has initialized by then. Events that were already delivered stay with Mixpanel.
- A refusal covers what earlier pages left behind: cookies on every parent domain of the page, and the unsent recordings of the token in every tab, also closed ones. A bookkeeping entry of Mixpanel's own recorder stays when it belongs to a closed tab without unsent events, because it does not name its project. It holds a replay ID, times and page addresses.
- Other open tabs do not hear of a refusal. Call `consent(false)` in every open tab of the site, or a tab that still has consent keeps sending and stores its data again.
- After withdrawal, `window.mixpanel` keeps its methods, but calls send and store nothing, and they are not repeated after a new grant. `opt_in_tracking` cannot undo a withdrawal. Only `consent(true)` can. An `init` during that time takes effect with the next grant.
- Mixpanel's own controls also work: `opt_out_tracking`, `opt_in_tracking`, `consent_mode`, `opt_out_tracking_by_default` and Do Not Track, which `ignore_dnt` overrides.
- The SDK keeps an identifier, registered properties, the first referrer and campaign parameters in the `mp_<token>_mixpanel` cookie or in localStorage. Batches wait in `__mpq_<token>_*`. Recordings wait in IndexedDB.
- Events contain the complete page address and referrer, including the query. Use `property_blacklist` or the `before_track` hook to remove properties.
- Hooks (`before_track`, `before_send_events` and seven others) can change or stop a call.
- `api_host`, `api_hosts` and `api_routes` can point at your own proxy.

## Optional features

Each of these is off by default.

```ts
createMixpanel({
  token: "YOUR_PROJECT_TOKEN",
  autocapture: {
    allow_selectors: ["#shop a", "#shop button"],
    input: false,
  },
  flags: { context: { plan: "pro" } },
  record_sessions_percent: 10,
  track_pageview: true,
});
```

| Option | Purpose |
| --- | --- |
| `autocapture` | Report clicks, rage clicks, dead clicks, input changes, submits, scroll depth, page views and page leaves. `true` covers the whole page. Limit it with `allow_selectors`, `block_selectors`, `allow_url_regexes` and `block_url_regexes`. Text is only sent with `capture_text_content`. |
| `track_pageview` | Report page views. `true` reports the first page only. Use `"full-url"` or another mode for route changes. |
| `flags` | Fetch feature flags and report exposures. `persistence` keeps variants between pages. |
| `visual_experiments` | Apply the changes of visual experiments that arrive as data: text, attributes, styles, order and visibility. |
| `record_sessions_percent`, `recording_event_triggers` | Record a share of the sessions, or start when an event matches. `start_session_recording()` starts by hand. |
| `record_heatmap_data` | Send the clicks and scroll depth that heatmaps need during a recording. |
| `record_console`, `record_network` | Add console calls and requests to a recording. Headers and bodies need an explicit list. |
| `remote_settings_mode` | Fetch the SDK settings of the project as JSON. |

A recording masks all text and all inputs, and blocks images, video and audio, unless you change the `record_mask_*` and `record_block_*` options. Passwords are always masked. A mask selector or class on a frame, or on anything around it, also masks the text inside, if the origin is the same. An unmask selector does not reach into the frame. Pictures in styles, such as backgrounds, are recorded as addresses or as embedded data, as in the original. Block the element to hide it, and keep private pictures out of stylesheets. Review what your pages show before you turn masking off.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin release 2.88.0 with its recorder and targeting files. The fixtures are recordings of the original with all traffic intercepted. The cases cover requests, stored values, queue order, return values and the content of recordings.

Differences from the original:

- Batches are updated in one synchronous step instead of behind a lock in localStorage. Two tabs that write at the same moment are covered by the browser's own order.
- Recorder data is stored in one IndexedDB transaction per change. `recorder_src`, `targeting_src`, `lib_base_path` and `cdn` are accepted and have no effect.
- `flush()` on the client, `forget` on withdrawal and `dispose()` do not exist in the original.
- `pause_session_recording` and `stop_session_recording` send everything that was recorded so far. The original can leave out events of the last few hundred milliseconds when a recording is paused or stopped right after its start.
- Link tracking starts when the document is parsed. The original waits for the load event when it starts late.
- Dead click detection does not see the original's own script elements. The original does not report a dead click in the first 100 ms after it inserts its recorder.
- Selectors for link and form tracking use the browser's `querySelectorAll`. The original has its own parser, which also accepts some selectors that are not valid CSS.
- When `record_mask_all_text` is off, text in a `contenteditable` element follows the rules for inputs, so it stays masked by default. The original records it.
- A frame that passes its recording to the page around it removes Mixpanel's preview token from its address. The original passes the address unchanged.
- A batch that is still being compressed when consent ends is not sent.
- Recordings follow the [limits of the shared recorder](https://ownside.dev/docs/reference/replay#differences-from-rrweb): canvas changes are images, style changes hold the complete attribute, and custom element definitions are not reported. A style element with several text nodes keeps all its rules in one text.

Not included, because they exist only as code or on Mixpanel's servers:

- JavaScript that an account adds to a visual experiment. Read the variant with `flags.get_variant` and run your own code.
- Mixpanel's visual editor for experiments and heatmaps, which is a remote application.
- Decisions of the service, such as flag assignment and geolocation.
