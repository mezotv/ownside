# @ownside/ahrefs

An experimental, independent implementation of the [Ahrefs Web Analytics](https://ahrefs.com/web-analytics) script. Bundle the ESM package with your application. It posts directly to `https://analytics.ahrefs.com/api/event` and loads no remote code or settings.

## Use the event handler

Import `ahrefs` from `ownside` and add `ahrefs(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **measurement** consent. All five standard events keep their names. The handler forwards page views. Declared custom events are included.

## Typed client

The client reports the current page when it starts, then each `pushState` and `popstate` navigation.

```ts
import { createAhrefs } from "@ownside/ahrefs";

const analytics = createAhrefs({ key: "YOUR_PROJECT_KEY" });
analytics.sendEvent("Signup", { props: { plan: "pro" } });
await analytics.flush();
```

Call `analytics.dispose()` to remove every listener and restore the history methods.

## Existing snippets

Remove the remote script and call the installer once. It exposes `window.AhrefsAnalytics` with `sendEvent` and `version`, then dispatches `AhrefsAnalytics-ready` on the document. Ahrefs has no command queue, so wait for that event before you call the global.

```ts
import { installAhrefs } from "@ownside/ahrefs";

installAhrefs({ key: "YOUR_PROJECT_KEY" });
window.AhrefsAnalytics.sendEvent("Signup");
```

| Script attribute | Option |
| --- | --- |
| `data-key`, `data-domain` | `key`, `domain` |
| `data-api`, `data-error` | `endpoint`, `errorEndpoint` |
| `data-instance` | `instance` (installer only) |
| `data-page-location` | `pageLocation`, a function that returns the address |
| `data-prop-<name>` | `properties` |
| `data-no-pageview-auto` | `autoPageViews: false` |
| `data-no-pageview-on-load` | `pageViewOnLoad: false` |
| `data-pageview-on-replace` | `pageViewOnReplace: true` or `"path"` |
| `data-no-link-click`, `data-no-form-submit` | `linkClicks: false`, `formSubmissions: false` |
| `data-track-scroll`, `-idle`, `-container` | `scroll: { idleSeconds, container }` |
| `data-track-visibility` | `visibility` |

## Data and consent

- Consent defaults to granted. Pass `consent: false` and call `consent(true)` after the visitor agrees. Withdrawal removes all listeners and cancels requests in progress. A new grant starts a new page view. Events sent while consent is denied are dropped.
- The package uses no cookies or storage. It sends the page address, title, referrer, languages, screen size and pixel ratio. Query parameters are removed unless they are campaign fields such as `utm_source`, `ref` or `gclid`. The fragment is kept.
- Link clicks send the link address, and form submissions send the form's action address. Field values are never read. Both are on by default, as in the Ahrefs script. Pages on localhost and automated browsers send nothing.

## Class names and scroll depth

Add `AhrefsAnalytics-event-<name>` as the first class on an element to report clicks, or submissions for a form. Add `AhrefsAnalytics-prop-<key>-<value>` for properties. Elements added later are included.

`scroll` reports the visible range and the reading time for each twentieth of the page. It sends on page hide, when the document is hidden and before the next page view. Reading time stops after `idleSeconds` without input.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin Ahrefs Web Analytics 1.2.0. The browser tests intercept all traffic and mask only the random scroll visit ID and error stacks.

Known differences:

- The installer takes options and does not read a script element. Ahrefs reads its attributes again for each event, so changing them later affects the vendor script only.
- `errorEndpoint` falls back to `https://analytics.ahrefs.com/api/error` when `endpoint` does not end in `/api/event`. Ahrefs uses the origin of its script.
- Elements are tracked in memory. Ahrefs writes marker properties such as `AhrefsAnalytics_click_tracked` on each element.
- Fallbacks for browsers without `MutationObserver`, `sendBeacon` or `CustomEvent` are omitted.
