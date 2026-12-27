# @ownside/cloudflare-zaraz

An experimental, independent implementation of the browser code of [Cloudflare Zaraz](https://developers.cloudflare.com/zaraz/). Bundle the ESM package with your application. It talks to Zaraz on your own Cloudflare zone and loads no remote code.

Zaraz runs most tools on Cloudflare's servers. The browser reports page views and events, and the server answers with cookies to set and requests to make. It can also answer with JavaScript. This package follows the cookies and requests, and never runs the JavaScript.

## Use the event handler

Import `cloudflareZaraz` from `ownside` and add `cloudflareZaraz(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. All five standard events keep their names. The handler forwards page views. For custom events, include `shareWith: ["cloudflare-zaraz"]` in the declaration.

## Typed client

```ts
import { createCloudflareZaraz } from "@ownside/cloudflare-zaraz";

const zaraz = createCloudflareZaraz();
zaraz.set("plan", "pro");
await zaraz.track("signup", { seats: 3 });
```

- `track(name, properties, onSent)` sends an event. The promise rejects when the server refuses it.
- `ecommerce(name, parameters)` sends one of the documented [e-commerce events](https://developers.cloudflare.com/zaraz/web-api/ecommerce/). Turn on e-commerce tracking in the Zaraz settings and for each tool first.
- `set(name, value, { scope })` adds a variable to every later event. The scope is `page`, `session` or `persist`, which is the default. Leave the value out to remove the variable.
- `fulfilTrigger(triggerId, ruleId, properties)` reports a trigger that your code detects.
- `spaPageview()` reports the current address as a new page.
- `debug(key)` and `preview(key)` set the key and reload the page. Call them without a key to stop.
- `flush()` waits for requests in progress. `dispose()` removes every listener.

## Existing snippets

Turn off automatic injection in the Zaraz settings, or remove the script, then call the installer once. It exposes `window.zaraz` with the functions above.

```ts
import { installCloudflareZaraz } from "@ownside/cloudflare-zaraz";

installCloudflareZaraz({ dataLayer: true });
window.zaraz.track("signup", { seats: 3 });
```

The installer throws an error if Zaraz is already on the page.

| Option | Purpose |
| --- | --- |
| `endpoint` | The path of Zaraz on your zone. Defaults to `/cdn-cgi/zaraz`. |
| `singlePage` | Report client-side navigation. Defaults to `true`. |
| `dataLayer` | Report `window.dataLayer`. Defaults to `false`. Pass `{ ignore: ["name"] }` to skip events. |
| `consentManager` | The purposes from your dashboard. They enable `zaraz.consent`. |
| `onSkippedCode` | Receives JavaScript that the server sent and the package did not run. |
| `consent` | Whether the visitor has agreed. Defaults to `true`. |

The original receives `singlePage` and `dataLayer` from the dashboard. Set both to match it.

Use `onSkippedCode` while you migrate. It shows which tools and triggers still depend on code from the server. Replace each one with your own listener and `track` or `fulfilTrigger`.

## Data and consent

- The first request describes the page: address, referrer, title, screen and window size, color depth, character set, time zone offset, cookies that scripts can read, and stored variables. Every event repeats this description.
- Variables with the `persist` scope use local storage and those with the `session` scope use session storage, under names that start with `_zaraz_`.
- The server chooses the cookies to set and the addresses to request. The package follows `http` and `https` addresses only.
- When a tool on the server asks for it, hiding or showing the page sends an event.
- Pass `consent: false` and call `consent(true)` after the visitor agrees. Nothing is stored or sent before that, except the choices and keys that the page sets itself through `zaraz.consent`, `debug()` and `preview()`. Other calls are dropped. `consent: false` deletes nothing that earlier pages stored.
- `consent(false)` removes all listeners, cancels requests in progress, and deletes the stored variables, also those of earlier pages. It deletes the cookies that the server set through this page. Cookies that the server set through an earlier page stay, because the package does not know their names. A new grant reports the page again.
- Consent applies to one tab. Call `consent(false)` in every open tab of the site, because a tab that does not hear of the withdrawal keeps sending and can store the visitor again.

`zaraz.consent` controls individual purposes and is separate from the `consent` option. The server reads the choices from the `cf_consent` cookie. Set `cookieName` if your dashboard uses another name. `zaraz.consent.set()` and `setAll()` write this cookie even while `consent` is `false`, because it records the visitor's decision. Withdrawal keeps it.

```ts
installCloudflareZaraz({
  consentManager: {
    onModal: (visible) => showMyDialog(visible),
    purposes: { abcd: { name: "Analytics" } },
  },
});
window.zaraz.consent.set({ abcd: true });
window.zaraz.consent.sendQueuedEvents();
```

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) use the two scripts that Cloudflare served on its own site, `zaraz.com`:

- The loader, `https://zaraz.com/cdn-cgi/zaraz/i.js`, with SHA-256 `6f16f201d6efdd8c8af95fc26b6b6df147a1f580bcf7b69e2a1c9428664266f7`.
- One response from `https://zaraz.com/cdn-cgi/zaraz/s.js`, with SHA-256 `147b04f5ba04e53fbdc8114b3dbdcc61a9161907713adc414ffc10bb00b0e177`.

Cloudflare generates the second script for each zone and request, so the same bytes cannot be downloaded again, and your zone's script can contain other features. The cases replace the instructions at the end of that response with synthetic ones, because the recorded ones belong to one visit. The browser tests intercept all traffic, decode the page description, and mask its random number and times.

Known differences:

- JavaScript from the server does not run. This includes custom HTML tools, browser code of individual tools, and the click, scroll, timer, form and visibility triggers that Zaraz builds in the browser.
- `zaraz.ecommerce()` has never been compared with the original, because neither script contained it. It sends a `track` event with `__zarazEcommerce: true`, the key that Cloudflare documents for its [HTTP Events API](https://developers.cloudflare.com/zaraz/http-events-api/). Check that your tools receive these events before you rely on it. The function always exists, and the original adds it only when e-commerce tracking is on.
- `zaraz.consent` follows the [public documentation](https://developers.cloudflare.com/zaraz/consent-management/api/). It has not been compared with the original, because neither script contained it. There is no built-in dialog, so use `onModal` to show your own. `sendQueuedEvents()` sends one `Pageview` event and does not replay other events.
- Of the browser events that tools can request, only `visibilityChange` is supported.
- The original listens for visibility changes when the server's script says so. This package does so when the server lists `visibilityChange` for a tool.
- The first request is a `fetch`, and the original loads a script. If it fails, later events are still sent, and the original keeps them in its queue.
- Internal fields such as `zaraz.pageVariables` and `window.zarazData` are not exposed.
