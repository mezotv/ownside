# @ownside/promptwatch

An experimental, independent implementation of the [Promptwatch](https://promptwatch.com/) client script. Bundle the ESM package with your application. It posts directly to `https://ingest.promptwatch.com/event` and loads no remote code.

## Use the event handler

Import `promptwatch` from `ownside` and add `promptwatch(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **measurement** consent. All five standard events keep their names. The handler forwards page views. Declared custom events are included.

The event API receives the name only. Declared fields stay out of this call.

## Typed client

The client reports the current page when it starts, then each `pushState`, `popstate` and `hashchange` navigation.

```ts
import { createPromptwatch } from "@ownside/promptwatch";

const promptwatch = createPromptwatch({ projectId: "YOUR_PROJECT_ID" });
const accepted = await promptwatch.track("signup");
```

`track()` resolves to whether the server accepted the event. `disable()` and `enable()` pause and resume sending. `flush()` waits for requests in progress and `dispose()` removes every listener.

## Existing snippets

Remove the remote script and call the installer once. It exposes `window.pwc`, runs the calls in `window.pwc.q` and reads `window.pwcConfig` for options that you do not pass.

```ts
import { installPromptwatch } from "@ownside/promptwatch";

installPromptwatch({ projectId: "YOUR_PROJECT_ID" });
window.pwc.track("signup");
```

| Script attribute | Option |
| --- | --- |
| `data-project-id`, `data-endpoint`, `data-debug` | `projectId`, `endpoint`, `debug` |
| `data-disable-auto-pageview` | `autoTrack: { pageView: false }` |
| `data-track-clicks` | `autoTrack: { clicks: true }` |

## Data and consent

- Each event sends its name, the page address with its query and fragment, the referrer, the first browser language and the time zone. After the first page view, the referrer is the last viewed page.
- Click events send only the name `click`. They carry nothing about the element.
- The package uses no cookies or storage.
- Consent defaults to granted. Pass `consent: false` and call `consent(true)` after the visitor agrees. Withdrawal removes all listeners and cancels requests in progress. A new grant sends a new page view. Queued calls are dropped if consent is denied during installation.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin [client.min.js](https://ingest.promptwatch.com/js/client.min.js) 0.1.0 with SHA-256 `2caf814d9fb7eab31007cb31312b2df96dc0b4792fdb963531e89488c7510633`. The browser tests intercept all traffic.

Known differences:

- The original contains a batch queue and a `trackErrors` setting, but version 0.1.0 never adds to the queue and never listens for errors. Both are omitted, with the `flushInterval` and `batchSize` settings.
- `track()` ignores a second argument in the original. The typed method does not accept one.
- The installer takes options and does not read a script element.
- Debug messages have different wording.
