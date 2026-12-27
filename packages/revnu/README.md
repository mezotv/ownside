# @ownside/revnu

An experimental, independent implementation of the [Revnu Tag](https://revnu.com/docs/revnu-tag). Bundle the ESM package with your application. It sends events directly to `https://revnu.com/api/measurement/collect` and loads no remote code.

## Use the event handler

Import `revnu` from `ownside` and add `revnu(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent.

`begin_checkout` becomes `checkout_started`. Other standard events are skipped. Custom events are skipped.

## Typed client

The client reports the current page when it starts, then each navigation to another path. It credits visits to ads, search engines, AI assistants and other websites.

```ts
import { createRevnu } from "@ownside/revnu";

const tag = createRevnu({ siteKey: "rk_your_site_key" });
tag.track("cta_clicked");
```

Revnu accepts only `cta_clicked`, `form_submitted`, `checkout_started`, `success_page`, `page_seen` and `tag_loaded`, without properties. `flush()` waits for requests in progress and `dispose()` removes every listener.

Clicks on Stripe payment links at `buy.stripe.com` are reported as `checkout_started`. The visitor ID is added to the link as `client_reference_id`, unless the link already has one.

## Existing snippets

Remove the remote script and call the installer once. It exposes `window.revnu`. Revnu has no command queue, so call the global after the installer.

```ts
import { installRevnu } from "@ownside/revnu";

installRevnu({ consent: "pending", siteKey: "rk_your_site_key" });
window.revnu.consent("granted");
```

| Script attribute                       | Option                            |
| -------------------------------------- | --------------------------------- |
| `data-site`                            | `siteKey`                         |
| `data-consent`                         | `consent`                         |
| `data-attribution-days="30"`           | `attributionDays`, from 1 to 90   |
| `data-attribution-policy="last_touch"` | `attributionPolicy: "last_touch"` |
| `data-endpoint`                        | `endpoint`                        |
| `data-identify`                        | `customerId` of `identification`  |

## Visitor identification

Revnu can answer the first event with a customer ID. Its script then loads `v1-id.js`, a pixel by Maverick Intelligence that starts RB2B and Vector to identify individual visitors. This is off by default. To use it, add the two packages and pass their factories:

```ts
import { createRb2b } from "@ownside/rb2b";
import { identification, createRevnu } from "@ownside/revnu";
import { createVector } from "@ownside/vector";

createRevnu({
  identification: identification({
    customerId: "42",
    rb2b: {
      companyKey: "COMPANY_KEY",
      create: (options) =>
        createRb2b({
          ...options,
          geography: { ipApiKey: "KEY_FROM_YOUR_SCRIPT" },
        }),
      peopleKey: "PEOPLE_KEY",
    },
    vector: createVector,
  }),
  siteKey: "rk_your_site_key",
});
```

- Replace `KEY_FROM_YOUR_SCRIPT` with the ip-api.com key from the RB2B script, or pass your own location function as `geography`. The key sends the visitor’s IP address to ip-api.com. RB2B’s default geofence requires a US location.
- The account keys belong to Maverick's RB2B account. `peopleKey` is `PLUS_KEY` and `companyKey` is `PRO_KEY` in `v1-id.js`. Leave out `rb2b` or `vector` to use only the other one.
- Leave out `customerId` to use the ID from Revnu's reply. `onIdentify` receives that ID, once, with or without this module.
- The account's settings come from `https://revnu.com/pixel-config/<ID>.json` as data. They decide on which domains and paths the services run, and whether Vector does. Without settings nothing starts.
- `installRevnu` also exposes `window.maverick` with `identify`, `trackingAllowed` and `vendorAllowed`.
- Nothing starts without consent, or when the browser sends Global Privacy Control. A denial stops both services and deletes what they stored, also on earlier pages.

## Data and consent

- Events send the page address and referrer without query and fragment, a visitor ID, a session ID, campaign parameters and ad click IDs. They also include the `_ttp` and `_rdt_uuid` cookies of other ad pixels.
- Email addresses and phone numbers in paths and campaign labels are removed. Everything after a path segment such as `reset`, `token` or `verify` is removed too.
- The visitor ID and campaign are stored in the `revnu_aid` and `revnu_attr` cookies and in local storage, for one year and `attributionDays`. The session ID is in session storage.
- Consent defaults to granted. `false` at the start, like `"pending"`, means that the visitor has not answered yet: nothing is sent, stored or deleted. `consent(false)`, and `"denied"` at any time, stop tracking and erase everything stored, also from earlier visits. `consent("pending")` after a grant also stops tracking and clears storage, but keeps the visit in memory, so a later `"granted"` continues with the same visitor. A new grant reports the page again.
- Use `googleConsent({ adUserData, adPersonalization })` to pass on the visitor's choices for Google Ads.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin [v1.js](https://revnu.com/v1.js) with SHA-256 `3a4b94263a5a20ee2571b817df3abd1dfbbf6c72f778bf62a5e2aeee9664b6d5` and `v1-id.js` with `6e1d8e8d7e0e8a878e9bc43010f35f41552035c16d1f2357780d995ab9c8a772`. The identification cases record which service starts with which keys, not the services themselves. The browser tests intercept all traffic and mask times and random IDs.

Known differences:

- **Visitor identification** leaves out these parts of `v1-id.js`: the registration of new domains, which only customer 1091 has (its unlisted domains are denied), the Radar service, `whenTracking`, the bootstrap queue and the internal methods that start with an underscore.
- The installer takes options and does not read a script element.
- The visitor ID handover and the Meta cookies that the script handles only on `revnu.com` are omitted.
- The fallback to `sendBeacon` for browsers without `fetch` and the console warning about consent that stays pending are omitted.
- `client.dispose()` and withdrawal of consent cancel requests in progress.
- The installer throws if the original script is already running on the page.
