# @ownside/plausible

An experimental, independent implementation of the [Plausible Analytics](https://plausible.io/docs) script. Bundle the ESM package with your application. It posts directly to `https://plausible.io/api/event` and loads no remote code or settings.

## Use the event handler

Import `plausible` from `ownside` and add `plausible(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **measurement** consent. All five standard events keep their names. The handler forwards page views. Declared custom events are included.

## Typed client

The client reports the current page when it starts, then each `pushState` and `popstate` navigation that changes the path.

```ts
import { createPlausible } from "@ownside/plausible";

const plausible = createPlausible({
  domain: "example.com",
  outboundLinks: true,
});
plausible("Purchase", {
  props: { plan: "pro" },
  revenue: { amount: 25, currency: "EUR" },
});
await plausible.flush();
```

Call `plausible.dispose()` to remove every listener and restore the history methods.

## Existing snippets

Keep the queue stub, remove the remote script and call the installer once. It reads the options from `plausible.init()`, drains `plausible.q` and replaces `window.plausible`. If the stub has an `init` function that the page has not called yet, tracking starts with that call.

```ts
import { installPlausible } from "@ownside/plausible";

installPlausible({ domain: "example.com" });
```

The new `pa-<id>.js` scripts contain the site domain and the features enabled in Plausible. Pass both to the installer, because the script ID itself is never sent. Options from `init()` override the installer's options, except for the domain.

| Older script | Option |
| --- | --- |
| `data-domain`, `data-api` | `domain`, `endpoint` |
| `hash` | `hashBasedRouting: true` |
| `outbound-links` | `outboundLinks: true` |
| `file-downloads`, `file-types`, `add-file-types` | `fileDownloads: { fileExtensions, addFileExtensions }` |
| `pageview-props`, `event-*` | `customProperties` |
| `exclusions`, `data-include`, `data-exclude` | `include`, `exclude` |
| `manual` | `autoCapturePageviews: false` |
| `local` | `captureOnLocalhost: true` |
| `tagged-events`, `revenue` | always on |
| `compat` | no equivalent needed, the address and body are the same |

`formSubmissions`, `transformRequest`, `logging` and `lib` work as in the new script. Plausible has no built-in 404 tracking. Call `plausible("404", { props: { path: location.pathname } })` on the error page.

## Tagged elements

Add `plausible-event-name=Add+To+Cart` to an element, form or link, or to one of its three closest parents. `plausible-event-<property>=<value>` adds a property, and `plausible-revenue-amount=10` with `plausible-revenue-currency=EUR` adds revenue. Use `--` in place of `=` if your editor rejects it. A tagged link reports its own event instead of an outbound click or download.

## Data and consent

- Consent defaults to granted. Pass `consent: false` and call `consent(true)` after the visitor agrees. Withdrawal removes all listeners and cancels requests in progress. A new grant starts a new page view. Events sent while consent is denied are dropped, including queued ones.
- Each event carries the full page address, the referrer and the site domain. Use `transformRequest` to remove private query parameters.
- Engagement events report scroll depth and foreground time when the page is hidden, loses focus or is replaced. After the first report, they need three more seconds or a deeper scroll.
- The package sets no cookies and stores nothing. It sends nothing when local storage has `plausible_ignore` set to `"true"`, on localhost or in an automated browser. `captureOnLocalhost` allows the last two.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin version 37 of the `pa-` script and six older variants. The browser tests intercept all traffic and mask the engagement time, keeping whether it passed three seconds.

Known differences:

- Requests always use `fetch` with `keepalive`. The older `compat` variant uses `XMLHttpRequest`.
- `meta` is sent whenever it is set. The new script ignores it, and the older ones send it.
- A `url` option always works. Among the older scripts only `manual` reads it.
- `customProperties` always gives way to a property on the event. With `event-*` attributes, an empty event property falls back to the attribute.
- `include` and `exclude` also work together with the new script's options.
- A tagged element needs an event name. For a tag with an empty name the vendor script can send an event without one.
