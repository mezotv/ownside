# @ownside/fathom

An experimental, independent implementation of the [Fathom Analytics](https://usefathom.com/docs) script. Bundle the ESM package with your application. It sends directly to `https://cdn.usefathom.com/` and loads no remote code or settings.

## Use the event handler

Import `fathom` from `ownside` and add `fathom(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **measurement** consent. All five standard events keep their names. The handler forwards page views. Declared custom events are included.

## Typed client

The client reports the current page shortly after it starts.

```ts
import { createFathom } from "@ownside/fathom";

const fathom = createFathom({ site: "ABCDEFGH", spa: "history" });
fathom.trackEvent("newsletter signup", { _value: 500 });
fathom.trackPageview({ url: "https://example.com/virtual" });
```

Values are in cents. Call `fathom.dispose()` to remove every listener and restore the history methods.

## Existing snippets

Remove the remote script and call the installer once. It exposes the same handle as `window.fathom`. Fathom has no command queue, so install before other code calls the global.

```ts
import { installFathom } from "@ownside/fathom";

installFathom({ site: "ABCDEFGH" });
window.fathom.trackGoal("GOALCODE", 1000);
```

| Script attribute | Option |
| --- | --- |
| `data-site` | `site` |
| `data-auto="false"` | `auto: false` |
| `data-canonical="false"` | `canonical: false` |
| `data-honor-dnt="true"` | `honorDnt: true` |
| `data-spa` | `spa: "auto"`, `"history"` or `"hash"` |
| `data-excluded-domains` | `excludedDomains` |
| `data-included-domains`, `data-allowed-domains` | `includedDomains` |
| custom domain in the script address | `endpoint`, such as `https://stats.example.com/` |

The global has `trackPageview`, `trackEvent`, `trackGoal`, `setSite`, `send`, `beacon`, `isTrackingEnabled`, `blockTrackingForMe`, `enableTrackingForMe` and `siteId`.

## Client-side navigation

`"history"` and `"auto"` follow `pushState` and `popstate`. They dispatch `pushstate` and `locationchangefathom` on the window, as Fathom does. A page can dispatch `locationchangefathom` itself to report a navigation. `"hash"` follows `hashchange` and adds the fragment to the reported path.

## Data and consent

- Consent defaults to granted. Pass `consent: false` and call `consent(true)` after the visitor agrees. Withdrawal removes all listeners and discards the current visit. Calls made while consent is denied are dropped.
- Each request carries the host, path, external referrer, site ID and a random number that prevents caching. The query is limited to campaign and search fields, including `utm_source`, `ref`, `q` and `gclid`. The canonical link replaces the current address when the page has one.
- A final beacon reports the visit length in seconds, up to 1800, when the page is hidden or replaced.
- The package sets no cookies. `blockTrackingForMe()` stores `blockFathomTracking` in local storage and shows a confirmation dialog. `enableTrackingForMe()` removes it.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin [script.js](https://cdn.usefathom.com/script.js) with SHA-256 `ccf2b4e65ead8bc452ba86f85c89626280ab9fa7b5c4af246f2c42dede516252`. The browser tests intercept all traffic and mask only the random number.

Known differences:

- The installer takes options and does not read a script element.
- Page views use an image that is not added to the document. Fathom appends a hidden image to the body.
- A malformed query value is skipped. In Fathom's script it raises an error and the page view is lost.
