# @ownside/clearbit

An experimental, independent implementation of the [Clearbit](https://clearbit.com) tag. Bundle the ESM package with your application. The client looks up the visitor's company at `https://reveal.clearbit.com`, posts events to `https://app.clearbit.com/v1` and loads no remote code.

> HubSpot has retired much of Clearbit. On 25 December 2026, `tags.js` answered with a 404 stub, even for the key of clearbit.com itself. This package follows archived copies of the tag. Check that your account still accepts requests before you use it.

## Use the event handler

Import `clearbit` from `ownside` and add `clearbit(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. All five standard events keep their names. The handler forwards page views. For custom events, include `shareWith: ["clearbit"]` in the declaration.

The standalone client settings still control company lookup and form capture.

## Typed client

```ts
import { createClearbit } from "@ownside/clearbit";

const clearbit = createClearbit({
  publishableKey: "pk_example",
  reveal: (company) => console.log(company.domain),
});
clearbit.page();
clearbit.identify("user-1", { email: "person@example.com" });
clearbit.track("Signed Up", { plan: "pro" });
await clearbit.flush();
```

- `page`, `identify`, `track`, `group` and `alias` take the arguments of Segment's analytics.js 3, on which Clearbit's client is based. The last argument can be a callback, which runs 300 ms later.
- `trackLink` and `trackForm` send an event for a click or a submission and then continue it.
- `clearbit.analytics` is the full object, with `on`, `once`, `off`, `ready`, `timeout`, `debug`, `setAnonymousId`, `noConflict` and `initialize`.
- `dispose()` removes listeners, timers and globals. Stored identifiers stay.

No page event is sent unless you call `page()` or set `initialize: { initialPageview: true }`.

## Existing snippets

Remove the `tags.js` script element and install the client with the key from its address.

```ts
import { installClearbit } from "@ownside/clearbit";

installClearbit({ publishableKey: "pk_example" });
```

The installer runs the calls that wait in `window.clearbit`, such as `["identify", "user-1"]`, and replaces the queue with the client. The company goes to `window.revealCallback`. A second call returns the current handle. The installer throws if the page already runs `tags.js`.

Clearbit generated `tags.js` for each account. Choose the parts that your account used:

| Option | Default | Effect |
| --- | --- | --- |
| `reveal` | `true` | Look up the company. Pass a function to receive it. |
| `tracking` | `true` | Provide the event client. |
| `forms` | `false` | Create `window.ClearbitForms`, which form libraries call with `addForm`. Pass `onFormReady` and `onWindowMessage` to handle forms and window messages. |
| `dataLayer` | `false` | Create `window.dataLayer` once the page is ready. Pass entries, or a function that returns them, to replace the pushes that your account generated. |
| `delivery` |  | `apiHost`, `retryQueue`, `crossDomainIdServers`, `addBundledMetadata` and `unbundledIntegrations`. |
| `initialize` |  | The second argument of `clearbit.initialize`: `initialPageview`, `plan`, `user`, `group`, `cookie` and storage options. |
| `integrations` |  | Local code for other tools that receive the same events. |

## Data and consent

- Consent defaults to granted. Pass `consent: false`, then call `consent(true)` after permission. Until then the client sends and stores nothing, and drops calls, including those that a snippet queued.
- `consent(false)` stops all work and drops events that wait for a retry. It deletes identifiers and traits, also if consent was never granted on this page, and the `_cb` cookie of Clearbit's server if scripts can reach it. `consent: false` at the start means that the visitor has not answered yet and deletes nothing. Consent applies to one page: pass a withdrawal to every open tab. A link or form that `trackLink` or `trackForm` holds back is followed at once. Delivered events cannot be recalled.
- The company lookup uses the visitor's IP address, so it is a request to Clearbit even if you send no event.
- Every event contains the page address with its query, the title, referrer, user agent, an anonymous ID, the user ID and `utm_` parameters.
- Cookies last for a year: `cb_anonymous_id`, `cb_user_id`, `cb_group_id`, `cb:context.referrer` for an ad click, and `cb_xid`, `cb_xid_fd` and `cb_xid_ts` for a shared ID. Traits are in local storage as `cb_user_traits` and `cb_group_properties`. Set `window.__clearbit_no_cookies = true` to move the first three to local storage.
- The page address can run calls through `cb_uid`, `cb_trait_…`, `cb_event`, `cb_prop_…` and `cb_aid`. Anyone who shares a link can use them.
- The package reads no form fields. `ClearbitForms` passes on form elements that a library announces, and only to your handlers. `onWindowMessage` receives messages from every site, so check `event.origin` in it.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin Internet Archive copies of the tag of clearbit.com: `tags.js` of 13 November 2021 (SHA-256 `30e432cc…`) and of 5 June 2023 (`dfe50823…`), and `tracking.min.js` 0.0.2 (`33579435…`) and `destinations.min.js` (`97311eca…`) of 11 December 2026. The browser tests intercept all traffic, replace the key with a placeholder and normalize IDs and times. No request has been tested against Clearbit's servers.

Not included:

- `forms.js`, which filled and shortened forms by account rules. The live address returns 404 and the Internet Archive has no copy, so its behavior cannot be observed. The `forms` handlers receive the same forms and messages.
- Destination code that Clearbit generated for an account. Use `dataLayer` and `integrations`.
- `clearbit.require` and the `Integrations`, `cookie`, `store` and `memory` modules, which expose the original's bundle.
- Order helpers on events for integrations, such as `revenue()` and `products()`. Clearbit's own code never reads them. Use `properties()`, `field()` or `proxy("properties.total")`.

Known differences:

- The company is requested as data and parsed, not run as a script. The server must allow requests from your origin. Otherwise set `revealUrl` to your own proxy.
- With `retryQueue`, the original leaves some delivered events marked as unfinished when it sends several at once, and a later page sends them again. This package removes each one once it is sent.
- A queued call that throws is reported, and the calls after it still run. In the original, they are lost.
- The original writes `debug` to local storage as the text "undefined" on every page. This package writes it only for `debug()`.
- Each `clearbit.initialize()` call from the page adds another delivery, so events are sent again for each one. The original does the same. Set `delivery` instead of calling it.
