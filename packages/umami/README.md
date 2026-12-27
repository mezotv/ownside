# @ownside/umami

An experimental, independent implementation of the [Umami](https://umami.is/docs/tracker-functions) tracker. Bundle the ESM package with your application. It posts directly to Umami Cloud or your own Umami server and loads no remote code.

## Use the event handler

Import `umami` from `ownside` and add `umami(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **measurement** consent. All five standard events keep their names. The handler forwards page views. Declared custom events are included.

## Typed client

The client reports the current page when it starts, then each navigation.

```ts
import { createUmami } from "@ownside/umami";

const umami = createUmami({ websiteId: "YOUR_WEBSITE_ID" });
await umami.track("signup", { plan: "pro" });
await umami.identify("user-1", { tier: "gold" });
```

`track()` sends a page view. Pass an object to send it as the whole payload, or a function that receives the page's fields and returns a payload. `flush()` waits for requests in progress. `dispose()` removes every listener, timer and observer.

## Existing snippets

Remove the remote script and call the installer once. It exposes `window.umami` with `track`, `identify`, `getSession` and `captureException`. Umami has no command queue, so call the global after the installer.

```ts
import { installUmami } from "@ownside/umami";

installUmami({ websiteId: "YOUR_WEBSITE_ID" });
window.umami.track("signup");
```

Settings in `window.umamiConfig` fill in options that you do not pass. Each script attribute has an option with the same name in camel case, such as `hostUrl` for `data-host-url`:

| Options | Purpose |
| --- | --- |
| `hostUrl`, `fetchCredentials` | The collector's address and the credentials mode. |
| `autoTrack`, `autoPageview` | Turn off automatic tracking, or only page views. |
| `domains`, `doNotTrack` | Limit tracking to host names, or honor the browser's setting. |
| `excludeSearch`, `excludeHash` | Remove the query or fragment from addresses. |
| `tag`, `distinctId`, `salt`, `saltRotation` | Label events, visitors and sessions. |
| `beforeSend` | A function, or the name of a global function, that edits or drops each payload. |
| `performance` | Measure the page. |
| `errors`, `release`, `environment` | Report exceptions. |

## Clicks

Add `data-umami-event="Name"` to an element to report clicks. Attributes such as `data-umami-event-plan="pro"` become event data. If `beforeSend` returns a promise, a click on a link waits for it before the page changes.

## Performance and errors

Both are off by default, as in the Umami script.

- `performance` sends TTFB, FCP, LCP, CLS, INP and the visit's duration once per page: after ten seconds, on page hide or before the next page.
- `errors` reports uncaught errors, unhandled rejections and `captureException` calls. Query strings, email addresses, tokens and labeled credentials are removed. Other text in an error message is sent. It sends at most 20 reports a minute, retries server errors twice and pauses after a 429 response.

## Data and consent

- Consent defaults to granted. Pass `consent: false` and call `consent(true)` after the visitor agrees. Withdrawal removes all listeners and cancels requests in progress, and forgets the session token and the ID from `identify`. Calls made while consent is denied are dropped. A new grant sends a new page view and new measurements.
- The package writes no cookies or storage. It keeps the session token from the server in memory. A visitor opts out with `localStorage.setItem("umami.disabled", "1")`.
- Each event sends the page address with its query and fragment, the referrer, title, language and screen size.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin [script.js](https://cloud.umami.is/script.js) with SHA-256 `ecbd9e7fc3deedc225125d237c7cc43835341313ab8b4d79435f66bba35b37c0`. The browser tests intercept all traffic. They mask IDs, exception times, performance durations and stack frames after the first line.

Known differences:

- The installer takes options and does not read a script element. `window.umamiConfig` is read once.
- The installer throws if another Umami script is already on the page. The original leaves the existing global in place.
- `captureException` sends nothing until consent is granted. The original has no consent setting.
- The retry schedule and the ten-second performance timer follow the script's code. The browser cases do not wait for them.
- Fallbacks for browsers without `crypto.randomUUID` are omitted.
