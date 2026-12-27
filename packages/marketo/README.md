# @ownside/marketo

An experimental, independent implementation of [Marketo Munchkin](https://experienceleague.adobe.com/en/docs/marketo-developer/marketo/javascriptapi/leadtracking/lead-tracking), Adobe's lead tracking script. Bundle the ESM package with your application. It covers both the `munchkin.js` loader and the versioned tracker it loads. The client posts to `https://<munchkin-id>.mktoresp.com` and loads no remote code.

## Use the event handler

Import `marketo` from `ownside` and add `marketo(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. The handler forwards page views and skips named events.

## Typed client

Create the client after the visitor grants permission. It creates the visitor cookie, reports the page visit and starts reporting link clicks.

```ts
import { createMarketoMunchkin } from "@ownside/marketo";

const munchkin = createMarketoMunchkin({ munchkinId: "AAA-BBB-CCC" });
munchkin.visitWebPage({ url: "/pricing/annual", params: "plan=pro" });
munchkin.clickLink({ href: "/files/guide.pdf" });
munchkin.dispose();
```

Pass `apiOnly: true` to skip the automatic page visit, for example in a single-page application. The client does not observe route changes, so call `visitWebPage` for each one.

## Existing snippets

Remove the remote loader and call the installer before `Munchkin.init`. It sets `window.Munchkin`, `MunchkinTracker`, `mktoMunchkin` and `mktoMunchkinFunction`.

```ts
import { installMarketoMunchkin } from "@ownside/marketo";

const Munchkin = installMarketoMunchkin();
Munchkin.init("AAA-BBB-CCC", { wsInfo: "j1RR" });
Munchkin.munchkinFunction("visitWebPage", { url: "/virtual" });
Munchkin.createTrackingCookie(true);
```

Calls made before `init` wait for it. Calling the installer twice returns the current handle.

## Settings

| Option | Effect |
| --- | --- |
| `cookieAnon: false` | Create no cookie for unknown visitors until a `mkt_tok` link, a forced cookie or a click on a submit button in a form with the `lpeRegForm` class. |
| `anonymizeIP` | Ask Marketo to anonymize the IP address. |
| `altIds` | Send a copy of each event to more Munchkin accounts. |
| `customName`, `wsInfo`, `externalSource` | Set the page name, workspace and external source. |
| `domainLevel`, `domainSelectorV2`, `cookieLifeDays`, `httpsOnly` | Control the cookie domain, lifetime and secure attribute. |
| `visitorToken`, `mkt_tok`, `orgId`, `_ecid` | Supply identities that Munchkin otherwise reads from the URL or cookies. |
| `useBeaconAPI: false` | Use keepalive `fetch` instead of `sendBeacon`. |
| `_itpMitigationForAll` | Renew the cookie through your Marketo landing page domain in every browser. Safari 12.1 and later always do this. |

## Data and consent

- Consent defaults to granted. Pass `consent: false` to either factory to send nothing and write no cookie. Call `consent(true)` to start. Withdrawal removes listeners and queued calls, and empties the hidden `_mkt_trk` form fields, as `dispose()` does. `consent(false)` deletes the `_mkto_trk` cookie, also if consent was never granted on this page. `consent: false` at the start means that the visitor has not answered yet and deletes nothing.
- `optOut(true)` also stores Marketo's `mkto_opt_out` cookie for two years, like a visit with `?marketo_opt_out=true`. A stored opt-out blocks every later `init`. Clear it with `?marketo_opt_out=false`, or call `optOut(false)` on a new client.
- Each event contains the visitor token, host, path, query, fragment and referrer. Clicks contain the link address. If Adobe's Visitor service, `kndctr_*` or `AMCV_*` cookies are present, events also contain the Experience Cloud ID.
- The visitor token is copied into hidden inputs named `_mkt_trk`, so a server-side form post can associate the lead. Add the `mchNoDecorate` class to a link or submit button to exclude it.
- Landing page details used for cookie renewal are kept in `localStorage`.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin the `munchkin.js` loader (prod r972) and tracker version 165 (r963). The browser tests intercept all traffic. They normalize only the request time and the random part of the visitor token.

Known differences:

- With `useBeaconAPI: false`, Munchkin sends clicks with synchronous XHR and holds the page for up to `clickTime` milliseconds. This package uses keepalive `fetch` and never blocks. `asyncOnly` and `clickTime` are accepted and have no effect.
- Munchkin fails to start if `localStorage` is blocked. This package continues without it.
- Munchkin adds `Date.prototype.getTimeAlias`. This package does not change built-in objects.
- Consent, `optOut`, `flush` and `dispose` are additions.
- `getCookie` responses set cookies from your landing page domain. That server behavior was not tested against a real Marketo account.
