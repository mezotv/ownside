# @ownside/pirsch

An experimental, independent implementation of the [Pirsch Analytics](https://docs.pirsch.io/get-started/frontend-integration) script. Bundle the ESM package with your application. It posts directly to `https://api.pirsch.io` and loads no remote code.

## Use the event handler

Import `pirsch` from `ownside` and add `pirsch(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **measurement** consent. All five standard events keep their names. The handler forwards page views. Declared custom events are included.

Scalar fields become string values in `meta`.

## Typed client

The client reports the current page when it starts, then each `pushState` and `popstate` navigation.

```ts
import { createPirsch } from "@ownside/pirsch";

const pirsch = createPirsch({ identificationCode: "YOUR_CODE" });
await pirsch.event("Signup", { duration: 42, meta: { plan: "pro" } });
```

`event()` settles when the browser accepts or refuses the beacon. `scan()` tracks elements that you added after the page loaded, `notFound()` reports a missing page and `clearSession()` stops the session requests. `dispose()` removes every listener and timer.

## Existing snippets

Remove the remote script and call the installer once. It exposes `window.pirsch`, `pirschInit`, `pirschNotFound` and, with sessions enabled, `pirschClearSession`. Pirsch has no command queue, so call the globals after the installer. Clicks, event rules and `pirschNotFound()` call `window.pirsch`, so a page can wrap it to change or drop their events.

```ts
import { installPirsch } from "@ownside/pirsch";

installPirsch({ identificationCode: "YOUR_CODE" });
window.pirsch("Signup");
```

Pass `extended: true` if you used `pirsch-extended.js`. That script marks every automatic event as interactive, ignores `stripAnchor` and has no event rules in `meta` elements.

| Script attribute | Option |
| --- | --- |
| `data-code`, `data-domain`, `data-dev` | `identificationCode`, `domain`, `dev` |
| `data-hit-endpoint`, `-event-`, `-session-` | `hitEndpoint`, `eventEndpoint`, `sessionEndpoint` |
| `data-include`, `data-exclude` | `include`, `exclude` |
| `data-disable-page-views`, `-history` | `disablePageViews`, `disableHistory` |
| `data-disable-query`, `-referrer`, `-resolution` | `disableQuery`, `disableReferrer`, `disableResolution` |
| `data-disable-outbound-links`, `-downloads` | `disableOutboundLinks`, `disableDownloads` |
| `data-strip-anchor` | `stripAnchor` |
| `data-path-prefix`, `-suffix`, `data-title-prefix`, `-suffix` | `pathPrefix`, `pathSuffix`, `titlePrefix`, `titleSuffix` |
| `data-enable-sessions`, `data-interval-ms` | `enableSessions`, `sessionInterval` |
| `data-tag`, `data-tag-<name>` | `tags`, with spaces in the names instead of hyphens |
| `data-download-extensions` | `downloadExtensions` |
| `data-outbound-link-event-name`, `data-download-event-name`, `data-not-found-event-name` | `outboundLinkEventName`, `downloadEventName`, `notFoundEventName` |

## Elements

Add `data-pirsch-event="Name"` to an element to report clicks, with `data-pirsch-meta-<key>`, `data-pirsch-duration` and `data-pirsch-non-interactive`. The class names `pirsch-event=Name` and `pirsch-meta-key=value` and the rules in `<meta name="pirsch-event">` elements also work. Add `data-pirsch-ignore` to a link to leave it out.

## Data and consent

- Consent defaults to granted. Pass `consent: false` and call `consent(true)` after the visitor agrees. Withdrawal removes all listeners and cancels requests in progress. A new grant sends a new page view. Events sent while consent is denied are dropped.
- Consent applies to one tab. Call `consent(false)` in every open tab of the site, because a tab that does not hear of the withdrawal keeps sending.
- The package uses no cookies or storage. It sends the page address with its query and fragment, the title, referrer and screen size.
- Outbound clicks send the link's address, including `mailto:` and `tel:` links. Set `disableOutboundLinks` or ignore links that contain private data.
- A visitor opts out with `localStorage.setItem("disable_pirsch", "1")`. The opt-out and the path rules are checked when tracking starts.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin [pa.js](https://api.pirsch.io/pa.js) with SHA-256 `1a4ecc8523188c79d671ee831c3089980ad6ede3a0d1f72213143ac0740039e7` and one case for `pirsch-extended.js`. To record again, save the extended script as `cdn-pirsch-extended.js` next to `pirsch.js`. The browser tests intercept all traffic and mask only the time in `nc`.

Known differences:

- The installer takes options and does not read a script element. Elements are scanned as soon as the document is parsed.
- `pirschInit()` can run again. It adds new elements and skips known ones. In the original, a second call reports each click twice.
- A failed event rejects with an `Error`. The original rejects with a string.
- `pirschInit`, `pirschNotFound` and `pirschClearSession` exist even when Pirsch ignores the page. They then do nothing.
- The older separate scripts `pirsch.js`, `pirsch-events.js` and `pirsch-sessions.js` are not pinned or compared.
