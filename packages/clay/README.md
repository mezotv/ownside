# @ownside/clay

An experimental, independent implementation of the [Clay](https://www.clay.com) web intent tag. Clay's tag is Snitcher's Radar SDK, set up for Clay. Bundle the ESM package with your application. The client calls `https://api.claydar.com` directly and loads no remote code. It requests your account's settings from Clay as JSON.

## Use the event handler

Import `clay` from `ownside` and add `clay(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. All five standard events keep their names. For custom events, include `shareWith: ["clay"]` in the declaration.

## Typed client

```ts
import { createClay } from "@ownside/clay";

const client = createClay({ siteId: "a1b2c3d4", consent: true });
client.track("signup", { plan: "pro" });
client.identify("person@example.com", { role: "admin" });
client.company("example.com", { plan: "pro" });
await client.flush();
```

The client reports each page view with the time spent on it, including client-side navigation, and sends heartbeats while the visitor is active. Call `page()` for a view that the address does not show. Events are sent in batches of up to 25, after five seconds at most, and by beacon when the page closes. Failed batches are repeated. `on("pageview", …)` and similar handlers observe events in the page. `dispose()` stops all work and removes every listener and wrapper. It drops waiting events, so call `flush()` first.

## Existing snippets

Remove the `init.v1.js` script element and install the client with the ID from its address.

```ts
import { installClay } from "@ownside/clay";

installClay({ siteId: "a1b2c3d4" });
```

The installer runs the calls that wait in `window.Claydar`, such as `["identify", "person@example.com"]`, and then replaces the queue with the client. It also sets `__RADAR_TRACKERS__.Claydar`. A second call returns the current handle.

## Data and consent

- `consent: false` sends and stores nothing until `consent(true)`. `consent(false)` stops all work and drops waiting events. That also deletes stored identifiers, even if consent was never granted on this page. `consent: false` at the start means that the visitor has not answered yet and deletes nothing. A `giveCookieConsent` that waits in the queue of an old snippet does not override `consent: false`. A later call does.
- Without a value, the page's consent platform decides: Cookiebot, OneTrust, Transcend or CookieYes, if it is present when the client starts. Accounts whose ID starts with "c" keep identifiers only for the tab until permission is given. Other accounts keep them for a year from the start, as Clay's script does.
- `denyCookieConsent()` and a refusal in a consent platform stop everything. `denyCookieConsent()` is remembered for a year. In Clay's script, both only move identifiers to session storage, and events continue. Set `cookieless: true` for that behavior.
- Every event contains the page address, title, referrer, user agent, a device ID, a session ID, saved traits and the periods in which the visitor used the page.
- Events also contain visitor IDs of Google Analytics, Intercom, HubSpot and Meta found in cookies. The client follows events sent through Segment or RudderStack on the page, and the domain of email addresses in them. Set `partners: false` to leave all of this out.
- Clay looks up the company behind the visitor's IP address. The client requests the result only for `getSpotterIdentification()`, a `window.SpotterSettings.callback`, or Google Analytics properties connected in your account.
- `urlFilters`, `allowedDomains` and `countryAllowed` that you pass in `settings` apply from the start: a page that they leave out sends no events. The rules of your Clay account apply once they have loaded, so the first page view can leave before them. Pass rules that must always hold in `settings`. Identifiers are still stored on pages that are left out.
- Storage keys start with `claydar_`. The device ID and a refusal are also kept in cookies. `spotter_data` and `radar_sn_*` are in session storage.

## Optional features

| Option | Effect |
| --- | --- |
| `formScope` | Follow forms inside this element or document, including frames from the same origin. Reports the domain of email addresses. If your account has form tracking, submissions and abandoned forms are sent with every value that the visitor entered. Password fields and fields that look sensitive are left out. |
| `deviceDigests` | Send digests of the device's hardware, screen, fonts, graphics and audio, which can recognize a browser without cookies. |
| `clicks: false` | Ignore the account's click and download tracking. Click events contain the text and `data-*` attributes of links and buttons. |
| `settings` | Override account settings, such as `features`, `allowedDomains` or `urlFilters`. |
| `apiEndpoint` | Use your own proxy. |

Clay's script always reads all forms and always computes the digests. Both are off here until you turn them on.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin `init.v1.js` (SHA-256 `e0a1f3d7…`) and Radar 1.23.1 (`dede9536…`), both retrieved on 24 December 2026. The browser tests intercept all traffic, use synthetic account settings, and normalize IDs, times and durations. Digests are compared by name, because their values depend on the device.

Not included:

- The tracker's internal objects, such as `Claydar.transport`, `consentManager` and `sessionManager`. Use the methods and handlers instead.
- A loader's failure report, because the client has no separate loading stage.
- Session recording. Radar 1.23.1 names the setting but contains no recorder.

Known differences:

- Fields that hold a CSRF token or a similar value of the site, such as `_csrf`, are never read. The original reads visible ones.
- A field that was ever a password field stays private, also after a button shows it as text. Fields for passcodes, one-time codes and card numbers are also recognized by `autocomplete` and by names such as `pwd` and `user_pass`. The original reads these values.
- A refusal that a consent platform reports before the client starts is respected. The original ignores it for accounts whose ID does not start with "c".
- CookieYes choices are read from `getCkyConsent().categories`, where CookieYes puts them, as well as from the top level, where the original looks.
- OneTrust groups must match exactly. The original also accepts a group whose name contains the ID of another.
- Page views during an outage are kept. The original loses them when service returns.
- The original checks the rules for pages once, after the account's settings have loaded, and not at all if they fail to load. This package checks the page of every event, also after client-side navigation and again before waiting events leave. Rules that you pass also hold back the domains of email addresses. The visit history in an event leaves out other pages that the rules exclude, and no company is looked up from an excluded page.
- Browsers whose `sendBeacon` fails use a `fetch` request that outlives the page. The original also avoids beacons in Safari 13 and earlier by user agent.
- Failure reports contain the stack of this package.
- Company matching and intent signals happen on Clay's servers and were not tested.
