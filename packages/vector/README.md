# @ownside/vector

An experimental, independent implementation of the [Vector](https://www.vector.co) contact identification pixel. Bundle the ESM package with your application. The client calls `https://api.vector.co` directly and loads no remote code. It requests your pixel's settings from Vector as JSON.

## Use the event handler

Import `vector` from `ownside` and add `vector(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. The handler forwards page views and skips named events.

## Typed client

Vector identifies individual people. Create the client after the visitor grants permission.

```ts
import { createVector } from "@ownside/vector";

const vector = createVector({ pixelId: "px_example" });
vector.on("pixel.loaded", ({ visitorId }) => console.log(visitorId));
await vector.identify("person@example.com", { plan: "pro" });
await vector.flush();
```

Creating the client reports the current page. Call `page()` after a client-side navigation. It sends each address once in a row. `identify` skips an ID that this browser sent last. Where storage is blocked, it sends at most one ID every five minutes instead. `dispose()` stops all work and removes every listener and wrapper.

## Existing snippets

Keep the `window.vector` queue stub and remove the script loader.

```ts
import { installVector } from "@ownside/vector";

const vector = installVector();
vector.load("px_example");
```

The installer runs the queued calls, then loads `window.vectorPixelId` when it is set. It exposes `vector`, `Vector`, `__vector_manager`, `vector_loaded` and LiveIntent's `liQd_did_006l` queue. A second call returns the current handle. Several pixels can load on one page and share one identity lookup.

## Data and consent

- `consent` defaults to granted. Pass `consent: false` to send and store nothing until `consent(true)`. Withdrawal stops pending work. `consent(false)` deletes the identifiers this package stored, also if consent was never granted on this page. `consent: false` at the start means that the visitor has not answered yet and deletes nothing. `dispose()` alone keeps the identifiers, and `consent(false)` after it still deletes them. Consent applies to one page: pass a withdrawal to every open tab.
- Every visit sends the page address, title, referrer, user agent and the location Vector derived from the visitor's IP address.
- For visitors in the United States, the client asks LiveIntent and the 5x5 graph, both through Vector's domain, for a hashed email address. It repeats this once a month per browser.
- LiveIntent requests include other vendors' visitor IDs found in cookies or local storage, such as `_fbp` or `ajs_user_id`. Email addresses in them are hashed. Set `partnerIds: false` to leave them out.
- In the United States, the client also opens Vector's `sync-container` page once per page load, in a hidden, sandboxed frame. LiveIntent's partners match their cookies there. The page runs in Vector's origin and cannot read yours. It returns its progress, which is kept in `_li_ss`. Set `partnerSync: false` to leave the frame out.
- One in ten failures of a LiveIntent request is reported to LiveIntent, with the failed address and message.
- A `v_e` query parameter identifies the visitor by that email address, and `v_t_*` parameters travel with it.
- The visitor ID is stored in local storage. Accounts with the cookie fallback also use a `vector_visitor_id` cookie for ten years. LiveIntent's part uses `_lc2_fpi`, `_lc2_fpi_js` and `lidids.*` cookies, and `_li_ss`.
- `block()` tells Vector that the visitor has withdrawn consent. `removeVisitor()` deletes the visitor ID and ignores the browser from then on.

To connect a consent manager in the vendor's own way, set `window.__vectorConsent.isIdentificationAllowed` or `window.__vectorIdentificationTcfPurposes` before loading. The equivalents for the company lookup outside the United States are `isIpCompanyLookupAllowed` and `__vectorTcfPurposes`. LiveIntent requests also follow TCF, GPP and US Privacy signals.

**Without agreement from `isIdentificationAllowed` or `__vectorIdentificationTcfPurposes`, the whole pixel waits.** It sends, stores and opens nothing: no page activity, no visitor ID, no company lookup and no LiveIntent. It deletes nothing yet, because the visitor may not have answered.

- Call `window.__vectorNotifyIdentificationConsent()` after each change of the answer. A TCF consent manager is followed without it.
- A refusal after an agreement works like `consent(false)`: it stops everything and deletes the identifiers. The pixel starts again when the visitor agrees.
- An error, or no answer within five seconds, counts as no agreement but deletes nothing.
- With TCF purposes set and no TCF consent manager on the page, the pixel does not start.

## Form capture

Vector's own script reads every form on the page. Here you choose what it may read, and the account's form setting still applies.

| Option | Effect |
| --- | --- |
| `formScope` | Report email and name fields of forms submitted inside this element. |
| `hubspotForms` | Follow HubSpot form submissions and `_hsq` identify calls. |
| `driftIdentity` | Report the email passed to `drift.identify`, when Vector has enabled it. |

```ts
const scope = document.querySelector("#signup");
if (scope) {
  installVector({ formScope: scope });
}
```

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin `pixel.js` with the SHA-256 digest `7e421806…` and its HubSpot form child script (both retrieved in December 2026). The pixel contains LiveConnect 3.21.0. All traffic is intercepted.

Known differences:

- Form capture skips CSRF tokens of the site, also if the name of the field mentions an email address, as in `email_csrf`. The original sends them.
- The LiveIntent part has the fixed settings that Vector's script contains. The script also accepts other LiveConnect accounts through `window.liQHub` and `window.liQd`. Those belong to other LiveIntent tags on the page, so this package leaves them alone. Use `@ownside/liveintent` for your own LiveIntent account.
- A refusal of identification stops the whole pixel. The original still sends page activity, creates a visitor ID, opens the LiveIntent sync page, sends LiveIntent's `rp/j` event, stores LiveIntent's cookies, and sends the ID that the site passes to `identify()` or `__cerebro`.
- Failure reports cover requests, identity lookups and the partner sync page. Reports about failures inside LiveConnect's own functions have no equivalent.
- Form capture is off until you choose a scope. Password fields are never read, even if their name also mentions an email address, as in `email_password`. The original sends them.
- Matching, enrichment and company lookups run on Vector's servers. Test them with a real account.
