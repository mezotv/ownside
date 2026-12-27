# @ownside/posthog

An experimental, independent implementation of the [PostHog JavaScript web SDK](https://posthog.com/docs/libraries/js). Bundle the ESM package with your application. The client talks to your PostHog project directly. It fetches project settings as JSON. Replay, survey displays, support chat and standalone Web Vitals use dynamic imports from your application. If your bundler splits these into separate files, deploy those files with your main bundle and keep earlier files available for visitors who still have a page open. The client never downloads scripts from PostHog.

## Typed client

```ts
import { createPostHog } from "@ownside/posthog";

const posthog = createPostHog({
  token: "phc_example",
  api_host: "https://eu.i.posthog.com",
  defaults: "2026-01-30",
  consent: false,
});
posthog.consent(true);
posthog.capture("order_completed", { amount: 32.5, currency: "GBP" });
posthog.identify("user-42", { plan: "pro" });
posthog.flush();
```

The other options have the names that PostHog documents, and so do the methods. `flush()` sends waiting events. `shutdown()` sends them and stops. `dispose()` stops without sending, and removes every listener, timer, observer, wrapped browser function and element.

While replay loads, the client remembers which event and URL rules matched in the current session. Recording starts when the recorder finishes loading. Activity before then is missing from the recording. Stopping recording cancels pending overrides.

Flag requests wait up to three seconds for project settings and pending replay and survey downloads, or less if you set a shorter `feature_flag_request_timeout_ms`. Support chat and Web Vitals do not delay flag requests.

Call `renderSurvey()` or `displaySurvey()` after `onSurveysLoaded()` reports `isLoaded: true`. Calls made while the survey interface downloads wait for it to load. Calls made before settings start that download can return without showing a survey. A change of visitor cancels queued displays. Navigating to a different address cancels queued inline displays so a later page cannot fill in answers from its URL. If the download fails, load and matching listeners receive `isLoaded: false` and an error.

## Use the event handler

Import `createOwnside` from `ownside` to manage events, consent and page views across vendors. See the [event handler guide](https://ownside.dev/docs/reference/events).

```ts
import { createOwnside, posthog } from "ownside";

const ownside = createOwnside({
  consent: { marketing: "pending", measurement: "pending" },
  vendors: [posthog({ token: "phc_your_project_token" })],
});
```

By default, only your events and page views are sent. Autocapture, replay, surveys and feature flags stay off, and addresses are sent without ad click IDs. Set `apiHost` for your own ingestion host. Do not also create this project with `createPostHog()`, because its events would count twice. Ownside reports it if you do.

Set `capture.webVitals` to `true` on the handler. PostHog groups the shared readings into `$web_vitals` without TTFB or element attribution. It sends `$pageleave` and the named summaries when enabled.

## Existing snippets

Keep the queue stub and remove the remote script loader. `installPostHog()` starts the clients that the page queued through `posthog.init`, including named ones, runs the queued calls and replaces `window.posthog`. A second call returns the same client.

```ts
import { installPostHog } from "@ownside/posthog";

const posthog = installPostHog();
posthog.capture("order_completed");
posthog.dispose();
```

On a page without a snippet, pass `token` and the other options to `installPostHog`.

## Data and consent

- Consent defaults to granted. `consent: false` waits for `client.consent(true)`, but a choice that is already stored wins. It covers the clients that a snippet queued, named clients and those that start later. Until the visitor decides, nothing is sent, stored or deleted. IDs of a returning visitor are read into memory, and a grant continues with them.
- `client.consent(false)` stops every client on the handle and forgets the visitor: IDs, properties, flags, the session, survey and chat state, and waiting recordings. This works also when consent was never granted on the page. Only the choice stays stored. A later grant starts with a new visitor. `client.consent(true)` does not capture the `$opt_in` event.
- After `client.consent(false)`, only a new grant starts the client again: `client.consent(true)` or `opt_in_capturing`. `reset()`, `clear_opt_in_out_capturing()` and changed options do not undo the refusal. PostHog alone clears the choice in both calls, and so does this package after `opt_out_capturing`. On a later page the stored refusal looks like `opt_out_capturing`, so pass the decision again there.
- `opt_in_capturing` and `opt_out_capturing` work as well. As in the original, `opt_out_capturing` keeps the stored visitor unless `opt_out_persistence_by_default` is set. A client that was created with `consent: false`, or that got `consent(false)`, forgets the visitor there too.
- While capturing is not permitted the client sends nothing at all, which includes settings, flags and surveys. Requests that are running are cancelled. Everything loads once permission is given. The original sends the settings and flag requests before permission.
- Other open tabs of the same site and project follow `consent(false)`: they forget the visitor and stop writing. They also follow the next grant, with the same new visitor. Tabs on another subdomain do not hear of either, so pass the decision there as well.
- `cookieless_mode: "always"` stores nothing on the device, removes what an earlier page stored once consent is granted or refused, and sends events without a device ID. Denied consent still sends nothing: `consent: false` waits, and `consent(false)` stops. To count a visitor without cookies, grant consent and set this mode. The decision is not stored, so pass it on every page. A page restored with the back button cannot detect a withdrawal made on another page, so call `consent(false)` there again. `opt_out_capturing` has no effect in this mode, as in the original, unless the client was created with `consent: false` or got `consent(false)`. `cookieless_mode: "on_reject"` sends nothing until the visitor chooses. After a rejection it **sends events without a device ID**, as PostHog does. Leave this option out if a rejection must stop all events.
- `respect_dnt`, `opt_out_useragent_filter`, `before_send`, `property_denylist`, `mask_all_text` and `mask_personal_data_properties` limit what is captured. A `before_send` function sees each event before it is sent.
- The client stores IDs, properties, flags and the session in `ph_<token>_posthog`, in a cookie and local storage unless `persistence` says otherwise. The consent choice is in `__ph_opt_in_out_<token>`. Surveys, chat, web experiments and replay keep their own keys.
- Only the same visitor in the same project can resume unfinished survey answers. When the client stores IDs in local storage, it saves the project token and visitor ID with those answers. Each submission has a separate storage key. Completing or dismissing a non-repeating survey stops automatic reminders for that round, even if another tab has an unfinished draft. If the client cannot store IDs locally, new answers stay in memory until the page closes or reloads.
- Autocapture is on by default, as in the original. It sends the text and attributes of clicked elements, but not what people type. Elements with the class `ph-no-capture` or `ph-sensitive` are left out. Set `autocapture: false` to turn it off.

Events are sent in batches every three seconds. Failed requests are tried again with growing delays, up to ten times, or three times when no reply arrives at all. When the page closes, waiting events use `sendBeacon` or a request that outlives the page.

### Resuming surveys across an upgrade

If you disable persistence while a survey is open, an ordinary form keeps its answers in memory. Completing or dismissing it prevents that draft from reopening on the current page. The client leaves the previously saved copy unchanged while persistence is disabled. After a reload with persistence enabled, the same visitor can see those earlier answers again if the survey reopens. An imported form needs access to storage to confirm that the older client has left it open.

On reload, the client looks for the newest submission that matches the project and visitor. If none exists, it can resume an older draft for that round with a matching project, visitor and valid submission ID. Drafts without ownership information stay untouched. The client saves a separate copy on import and links it to the older draft. If storage is full, it can still save this link inside an existing submission copy. If it cannot save the link, it leaves the draft untouched. Free space without deleting survey or visitor data and reload to retry. The submission copy takes precedence on reload.

If the client sees an older tab replace the shared draft with a different submission, it keeps the imported answers separate. You can finish the original form or resume it after a reload. If the linked draft disappears, the client treats it as completed or dismissed. An older client leaves no history, so a replacement that also disappears between checks looks like a dismissal.

**Before rolling back, close affected surveys in PostHog and suspend direct display in your application.** Disable calls to `renderSurvey()` and `displaySurvey()` in the rollback build, including calls that pass a survey definition directly. An older client can display a supplied survey without checking whether PostHog has closed it. Restoring this version cannot undo responses already sent.

When a visitor resumes an older draft and completes or dismisses it here, this version leaves the shared copy intact for older tabs. A rollback can show that survey again with stale answers, even for a non-repeating survey. Visitors can submit those answers twice. Keep both automatic and direct display disabled until the older client is gone or the matching `inProgressSurvey_<id>` entry (with `_<iteration>` for a numbered round) has been removed from that browser. Check the project, visitor and submission before removing a draft. Other tabs can still be using it.

Older clients can see only the earlier round-wide copy, which may be out of date. To recover newer unfinished answers after a rollback, restore this version and reload with the same project and visitor in the same browser. Keep local storage intact. A reset or consent withdrawal erases survey state. Edits made in different versions do not merge.

## Features

| Feature | How to turn it on |
| --- | --- |
| Page views, page leaves, scroll depth, sessions | On by default. `capture_pageview: "history_change"` also follows address changes. |
| Autocapture, rage clicks, copied text | `autocapture`, `rageclick` |
| Heatmaps, dead clicks | `capture_heatmaps`, `capture_dead_clicks`, or the project's settings |
| Web vitals | `capture_performance`, or the project's settings |
| Feature flags, payloads, early access features | On by default. `bootstrap` gives values before the first request. |
| Error tracking | `captureException`, and `capture_exceptions` for errors that nothing caught |
| Session replay | Project settings and `session_recording`. Turn it off with `disable_session_recording`. |
| Surveys | Project settings. Turn them off with `disable_surveys`. |
| Support chat | Project settings, `conversations.theme`, and `posthog.conversations` |
| Web experiments | `disable_web_experiments: false` |
| Logs and metrics | `posthog.logger`, `captureLog`, `posthog.metrics`, and the `logs` and `metrics` options |
| Headers that connect your backend | `tracing_headers`, `trace_propagation_targets` |
| Segment, Sentry, Crisp and Intercom | `segment`, `sentryIntegration()` or `SentryIntegration`, `integrations` |
| Tools for AI agents (WebMCP) | `capture_webmcp` |

### Session replay

Recording follows the project's sampling, minimum duration, linked flag, and URL and event triggers, including trigger groups. All inputs are masked unless `maskAllInputs` is `false`, and passwords are always masked unless `maskInputOptions` says otherwise. Use the class `ph-no-capture` to hide an element and `ph-mask` to hide its text. Console output, network requests, canvas pictures and JSON-LD are recorded only when the page or the project asks for them.

If you turn on `recordBody` or `recordHeaders`, known secrets and payment details are removed. That cannot find every secret, so use `maskCapturedNetworkRequestFn` for requests with personal data.

### Site apps

Site apps are code that PostHog's script downloads and runs. This package does not run downloaded code. Bundle the app and pass it with its ID:

```ts
createPostHog({
  token: "phc_example",
  opt_in_site_apps: true,
  site_apps: [
    {
      id: 17,
      init: ({ callback }) => {
        callback(true);
        return { processEvent: ({ event }) => console.log(event.event) };
      },
    },
  ],
});
```

An app runs only when the project lists its ID. Apps that the page itself put in `_POSTHOG_REMOTE_CONFIG` also run.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin posthog-js 1.467.13 and use synthetic accounts. The browser tests intercept all traffic and mask times, generated IDs, durations and device details. Test a real project before production use.

### Not included

- **Toolbar.** It is an application for project members that PostHog serves with a temporary login. `loadToolbar` does not exist, and toolbar links do nothing.
- **Product tours.** PostHog removed them, and their methods do nothing in the pinned version.
- **Code from the project.** Site apps are described above. HTML in surveys and web experiments is cleaned, which removes scripts, event handlers and unsafe links.
- **Internal objects.** `sessionManager`, `persistence`, `sessionRecording`, `requestRouter`, `autocapture`, `heatmaps`, `experiments` and similar members of the original object are not exposed, nor are `_overrideSDKInfo`, `flagsEndpointWasHit` and `decideEndpointWasHit`. `client.consent` is a method here and an internal object in the original.
- **Options about loading scripts.** `strict_script_versioning`, `external_scripts_inject_target`, `disable_external_dependency_loading`, `require_subresource_integrity`, `prepare_external_dependency_script`, `prepare_external_dependency_stylesheet` and `advanced_disable_toolbar_metrics` have nothing to act on. `ip` and `upgrade` do nothing. Most `__preview_*` options are absent.

### Different on purpose

- With `cookieless_mode: "on_reject"`, `client.consent(false)` drops the waiting and failed events of the visitor before events without an ID follow. PostHog's own `opt_out_capturing` still sends them, as in the original.
- `metrics` calls before `init` are ignored instead of queued.
- The client's own requests are never recorded, measured or given tracing headers.
- The original hides the browser's console message for an unhandled rejection that it captures. This package leaves it visible.
- The debug properties about loading extension scripts (`$sdk_debug_extensions_init_*`) are not sent. `$posthog_config` in a recording lists this package's options.
- WebMCP field descriptions have their own wording, and secrets in tool calls are removed by an independent set of rules.

### Session replay

- The shared Ownside recorder makes the recording. It writes the event format that PostHog's player reads. The comparison covers what PostHog adds to a recording: when it starts and stops, snapshots, notes, masking, buffering, limits, console, network and canvas. It does not compare each change to the page, because node numbers and the grouping of changes differ from rrweb.
- Recording across frames from other origins (`recordCrossOriginIframes`) has browser tests but no comparison with the original. Both pages must name each other: set `session_recording.allowedParentOrigins` in the frame and `session_recording.allowedFrameOrigins` in the page around it. Only exact origins count, not `"*"`. Without them nothing is posted or accepted, and the console shows a warning. The original sends a recording to any page that frames it, and accepts one from any frame.
- While `maskAllInputs` is on, text in a `contenteditable` element is masked too. The original records it.
- Hidden inputs that hold a CSRF token or a similar token of the site are masked, also with `maskAllInputs: false`. The original records them.
- Bodies of requests and responses are always read in parts, and reading stops after 1,000,000 bytes. `streamNetworkBody` therefore has no effect. The original reads the whole body unless that option is on.
- Large style sheets are read at once. The original spreads that work over time, so `inlineStylesheetBudgetRules` is absent.
- Moving a recording between two clients on a page is not supported. `$sdk_debug_replay_rrweb_*`, `$sdk_debug_replay_unstringifiable_events_dropped` and `$replay_recorder_restarted`, which describe the original's separate rrweb script, are not sent.

### Surveys

- Class names and custom properties are the same, but the style sheet, rating faces and icons are Ownside's own. The "Survey by PostHog" link has no logo.
- Links in a survey open only with a safe protocol.

### Support chat

- The chat has its own look inside a shadow root on `ph-conversations-widget-container`. `--ph-conv-*` properties from the page still apply. The launcher stays visible as a close button while the chat is open, and its unread label reads "Open chat, 3 unread".
- Text on the accent color is black or white, whichever has more contrast. Images must use HTTPS.
- The chat disappears while capturing is not permitted, and stores nothing when persistence is disabled. The original does neither.
- `getUnavailableReason` never returns `disabled_for_toolbar`, `load_failed` or `extensions_unavailable`. Calls that are open when the chat closes are rejected.
