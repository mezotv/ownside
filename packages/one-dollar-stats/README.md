# @ownside/one-dollar-stats

An experimental, independent implementation of the [One Dollar Stats](https://onedollarstats.com/) script. Bundle the ESM package with your application. It sends events directly to `https://collector.onedollarstats.com` and loads no remote code, including for the localhost debug window.

## Use the event handler

Import `oneDollarStats` from `ownside` and add `oneDollarStats(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **measurement** consent. All five standard events keep their names. The handler forwards page views. Declared custom events are included.

## Typed client

The client reports the current page when it starts, then each `pushState` and `popstate` navigation to another path.

```ts
import { createOneDollarStats } from "@ownside/one-dollar-stats";

const stats = createOneDollarStats();
stats.event("signup", { plan: "pro" });
stats.event("order", "/checkout/[id]", { currency: "USD" });
```

`view()` reports a page view and accepts the same optional path and properties. It ignores a path that it has just reported. `flush()` waits for requests in progress and `dispose()` removes every listener.

## Existing snippets

Before removing the remote script, copy its settings into installer options using the table below. The installer does not read script attributes. If you omit the options, it uses the default collector, collects page views automatically and leaves hash routing off.

Remove the remote script, then call `installOneDollarStats(options)` once. It creates `window.stonks` and throws if another script has already set it. One Dollar Stats has no command queue, so call `event` and `view` only after installation.

For example, if the script used `data-autocollect="false"` and `data-hash-routing="true"`, keep manual page views and hash routing enabled as follows.

```ts
import { installOneDollarStats } from "@ownside/one-dollar-stats";

installOneDollarStats({ autocollect: false, hashRouting: true });
window.stonks.view();
window.stonks.event("signup");
```

| Script attribute                 | Option                                |
| -------------------------------- | ------------------------------------- |
| `data-hostname`, `data-url`      | `hostname`, `url`                     |
| `data-autocollect="false"`       | `autocollect: false`                  |
| `data-hash-routing="true"`       | `hashRouting: true`                   |
| `data-props="plan=pro;team=web"` | `props: { plan: "pro", team: "web" }` |
| `data-devmode="true"`            | `devmode: true`                       |
| `data-debug="docs.example.com"`  | `devmode: true` and `hostname`        |

## Markup

- Add `data-s-event="Name"` to an element to report clicks, with `data-s-event-props="plan=pro"` and `data-s-event-path="/path"`.
- Set the path with `data-s-path` on the body or `<meta name="stonks-path" content="/products/[id]">`.
- Add properties to page views with `data-s-view-props` on any element or `<meta name="stonks-props">`.
- Turn page views on or off for a page with `data-s-collect` on the body or `<meta name="stonks-collect">`.

Each `data-s-` attribute also works in the `data-s:` form.

## Local development

Pages on localhost send nothing by default. With `devmode: true`, events are sent with a debug flag and logged to the console. If you also set `hostname`, a small window shows the outcome of each event.

## Data and consent

- Page views send the address without its query and fragment, `utm_` values, properties and a referrer from another website.
- The package uses no cookies or storage. Known bots and automated browsers send nothing.
- Consent defaults to granted. Pass `consent: false` and call `consent(true)` after the visitor agrees. Withdrawal removes all listeners and cancels requests in progress. A new grant sends a new page view. Events sent while consent is denied are dropped.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin [stonks.js](https://assets.onedollarstats.com/stonks.js) with SHA-256 `ff8d522ab6fd5b5436d651b249aeeafddb71a108633ee44e022866079014c791` and its debug window, `stonks-debug.js`, with `6571df1981512f342ad6be4ff786a0645eb01acf3e70a1ecb372856cb50ad70f`. To record again, save both files in the reference directory. The browser tests intercept all traffic, mask event times and hide the test browser's automation markers from both sides.

Known differences:

- The installer takes options and does not read a script element.
- The debug window shows the same messages with simpler styling and colored dots instead of icons. Console messages have different wording, and the message at startup is omitted.
- The original stops writing to the debug window after a failed health check. This package does the same, but does not check the server when you set `url`, even to the default address.
- The original treats a script without its own element as hash-routed. Here, hash routing is always an explicit option.
