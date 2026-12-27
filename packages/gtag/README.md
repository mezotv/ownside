# @ownside/gtag

An experimental, independent implementation of the [Google tag](https://developers.google.com/tag-platform/gtagjs) (`gtag.js`) for Google Analytics 4, Google Ads and Floodlight. Bundle the ESM package with your application. The client sends hits straight to Google's endpoints and loads no remote script or settings.

## Typed client

```ts
import { createGtag } from "@ownside/gtag";

const gtag = createGtag({ consent: true, region: "GB" });
gtag.consentDefault({ ad_storage: "denied", analytics_storage: "denied" });
gtag.config("G-XXXXXXXXXX");
gtag.config("AW-123456789");
gtag.event("purchase", {
  currency: "GBP",
  transaction_id: "T-1",
  value: 32.5,
});
gtag.consentUpdate({ ad_storage: "granted", analytics_storage: "granted" });
await gtag.flush();
```

`config` measures a page view unless you pass `send_page_view: false`. Send a Google Ads conversion with `send_to: "AW-123456789/label"` and a Floodlight activity with `send_to: "DC-1234567/group/activity+standard"`. `get` passes `client_id`, `session_id`, `session_number`, `gclid` or a config field to a callback. `dispose()` cancels waiting events and removes every listener, observer, timer, frame, hidden `_gl` field and shared visitor ID (`gaGlobal`). Links and form addresses that were decorated for another domain keep their `_gl` value.

## Use the event handler

Import `createOwnside` from `ownside` to manage events, consent and page views across vendors. See the [event handler guide](https://ownside.dev/docs/reference/events).

```ts
import { createOwnside, googleAnalytics } from "ownside";

const ownside = createOwnside({
  consent: { marketing: "pending", measurement: "pending" },
  vendors: [googleAnalytics({ measurementId: "G-XXXXXXXXXX" })],
});
```

This covers Google Analytics 4 only. Without marketing consent, page addresses are sent without click IDs. Do not also create this account with `createGtag()`, because its events would count twice. Ownside reports it if you do.

Set `capture.webVitals` to `true` on the handler. Google Analytics 4 receives shared Web Vitals and timing summaries as named events.

## Existing snippets

Keep the queue stub and remove the script loader. The installer drains `dataLayer`, answers later calls and defines `window.gtag` if the page has not.

```ts
import { installGtag } from "@ownside/gtag";

const tag = installGtag({ region: "GB" });
tag.dispose();
```

Pass `dataLayer: "name"` for a queue with another name. A second call returns the current handle. Messages such as `{ event: "name" }` stay in the queue for Google Tag Manager, and their values become part of the data layer.

Like the original, the installer pushes `gtm.dom` and `gtm.load` events, numbers events with `gtm.uniqueEventId`, runs functions and method lists in the queue, calls `eventCallback` and keeps the newest 300 entries. It shows each configured ID in `google_tag_manager`, with `dataLayer.get`, `set` and `reset`, and the Consent Mode state in `google_tag_data.ics`. `dispose()` removes these entries and leaves the two objects themselves, empty, because other Google tags share them. If this package created `window.gtag`, the last Ownside tag on the same queue removes it, so the function keeps working for a container of `@ownside/google-tag-manager` that is still installed. A `gtag` function of the page itself stays. The original has no way to stop and never removes the function. `createGtag` touches neither `google_tag_manager` nor `google_tag_data.ics`.

## Account settings

Google puts the settings of an account inside the script it serves. This package fetches none of them, so copy the ones you use from the admin pages:

```ts
const gtag = createGtag({
  region: "GB",
  tags: { "GT-XXXXXXX": ["G-XXXXXXXXXX", "AW-123456789"] },
  destinations: {
    "G-XXXXXXXXXX": {
      collectionRegion: "region1",
      enhancedMeasurement: {
        downloads: true,
        forms: true,
        history: true,
        outboundClicks: true,
        scrolls: true,
        siteSearch: ["q", "s", "search", "query", "keyword"],
        videos: true,
      },
      keyEvents: ["purchase"],
      linkedDomains: ["partner.example"],
    },
  },
});
```

| Setting | Purpose |
| --- | --- |
| `region`, `country` | Where the visitor is. Regional consent defaults and privacy rules depend on it. The original learns it from Google's servers, and without it regional defaults do not apply. The most specific default wins: a subdivision before its country, and a country before everywhere. |
| `tags` | The destinations behind a Google tag ID. |
| `containerId` | The numeric ID of the Google tag that hits report. Everything works without it. Accounts with the same number behind one tag share their visit requests. |
| `enhancedMeasurement` | Automatic events. All are off until you enable them. |
| `createdEvents`, `modifiedEvents`, `keyEvents` | The event rules of the property. |
| `linkedDomains` | Domains that share a visitor. Text matches a part of the host. Pass a regular expression for more control. |
| `internalTraffic`, `sessionMinutes`, `redaction`, `regionalPrivacy`, `googleSignals`, `stitchVisitors` | The matching admin settings. |
| `userData` | User-provided data for Analytics, and enhanced conversions for Google Ads and Floodlight. See below. |

## Website call conversions

Pass a conversion action and the number on your page. The tag asks Google for a forwarding number and shows it in place of yours:

```ts
gtag.config("AW-123456789/label", {
  phone_conversion_number: "1-650-555-0100",
  phone_conversion_css_class: "phone",
});
```

`google_wcc_status` tells how the last replacement went. Without a class or a `phone_conversion_callback`, the tag looks for the number in the text of the page and also changes the `tel:` link around it. It needs `ad_storage`. `dispose()` stops the refresh and puts the first number back.

A `config` command for a conversion action measures no page view. Later events without `send_to` count as conversions for that action.

## Data and consent

There are two controls:

- `consent` decides whether the tag runs at all. While it is `false`, the tag sends nothing, sets no cookies and drops events. Their callbacks still run, so that a page waiting to navigate is not stuck. This equals loading the script only after consent.
- Consent Mode (`consentDefault`, `consentUpdate` or `gtag("consent", …)`) works as in the original. The tag runs, and with denied storage it sends hits without cookies or advertising IDs to Google. Use `consent: false` if you do not want those.

A grant after a withdrawal starts afresh. It repeats the `set`, `consent` and `config` commands given so far, so configured page views are measured again. Withdrawal keeps existing cookies on purpose, because other Google tags on the page share them. Delete them yourself if your site needs that.

The tag also follows IAB TCF (with `gtag_enable_tcf_support`), GPP and US Privacy signals. `ga-disable-<ID>` and the Google Analytics opt-out add-on stop Analytics for a property.

Analytics keeps `_ga` and `_ga_<ID>` cookies. Google Ads and Floodlight keep `_gcl_au`, `_gcl_aw`, `_gcl_dc`, `_gcl_gb`, `_gcl_ag` and `_gcl_gs` cookies and one `_gcl_ls` entry in local storage. Call conversions keep the address of the number request in local storage. Analytics hits are batched for a few seconds and leave with a beacon when the page closes. Failed Analytics hits are not repeated. A conversion or Floodlight activity that cannot be delivered goes to the alternative addresses of the original.

### Clicks

The tag reads `gclid`, `wbraid`, `gbraid`, `dclid`, `gad_source` and the click IDs that Google hides in other parameters of its own links. It also asks for the click when a Google or YouTube page opened the window, or when the page runs in the web view of a Google app. It sends `gcl_setup` to `www.google.com`, `www.youtube.com` or `m.youtube.com` with `postMessage`. Clicks are stored only with `ad_storage`. `_gac_` cookies of older Google Analytics versions are read, and a counted conversion is added to a `_gac_gb_` cookie. Set `conversion_linker: false` to turn click storage off.

### User-provided data

`gtag("set", "user_data", { email: "person@example.test" })` normalizes and hashes the values with SHA-256 in the browser. Nothing is sent until the destination has a `userData` setting. Analytics properties send the values with the events in `userData.events`. Google Ads and Floodlight send them with conversions, and Google Ads also with other events that carry `user_data`, such as `form_submit` for leads. While `ad_user_data` is denied, no destination gets contact details, hashed or not, and the page is not searched for them. This includes a denial that arrives while the values are being hashed. Reading contact details from the page is off by default:

```ts
const destinations = {
  "AW-123456789": {
    userData: {
      // Search a part of the page for contact details.
      automatic: {
        address: true,
        email: true,
        phone: true,
        scope: "#checkout",
      },
    },
  },
  "AW-987654321": {
    // Or say where they are: a selector, a global variable or a data layer value.
    userData: { fields: { email: "#email", phone_number: "dataLayer.phone" } },
  },
};
```

## Tags of a container

`tagManager(id)` sends the events of Google Tag Manager tags. [`@ownside/google-tag-manager`](https://ownside.dev/docs/integrations/google-tag-manager) uses it, and most pages do not need it.

```ts
const container = gtag.tagManager("100000009");
container.linkConversions();
container.config("G-XXXXXXXXXX");
container.event("AW-123456789/label", "conversion", { value: 2 });
```

`container.sendContacts("AW-123456789", { user_data })` reports contact details without a conversion. `container.findContacts({ email: true })` looks for them on the page. Both run only when a tag or variable of the container asks for it. Sending needs `userData` in the settings of the account.

These commands are not repeated after a new `consent(true)`, because a container fires its own tags again.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin the scripts that Google served for a Google Analytics, a Google Ads and a Floodlight tag (release `6cg1h1`, SHA-256 of `gtag.js`: `d7c869f0c2c95634aa9f7ba85936330045013063e560bdd8a39b9b1b1ae024ad`). Call conversions are pinned to `call-tracking_9.js` (`6d8f8fd6de0b42e3acc7b2f3005c599e9f54d21355c3d6850a5c13daca10d5ad`). Account settings are synthetic. Enhanced conversions are pinned to the scripts of a Google Ads (`aa0e99d124f1a142ff0498036e685552f8aa451ad67bd652ccf126de9b14297e`) and a Floodlight (`01aa5e1368db126a1af743a571c8773023649b56510fc9d97e43f49128874ad9`) account that use the feature. The cases cover commands, routing, the data layer, click sources, Merchant Center (`MC-`), batching, Consent Mode, privacy strings, enhanced measurement, event rules, cross-domain links, conversions, enhanced conversions, contact detection, call conversions, remarketing and every Floodlight counting method. All traffic is intercepted, and timestamps, generated IDs and device hints are normalized. No case was tested against a real account.

Known differences:

- **Server addresses**: the original uses any text in `server_container_url` and `transport_url`, also a `javascript:` address in its frame. This package drops the event unless the address, or a path of your site, uses HTTP or HTTPS. Requests that a server container asks for follow the same rule.
- **Refusals**: the original still sends the Analytics events that wait in a batch when `analytics_storage` is denied, with the visitor ID. This package drops them. A conversion whose contact details are being hashed at that moment leaves without cookies.
- **Opt-outs**: a property that `ga-disable-<ID>` or the add-on turns off also stores no visitor from a `_gl` link and decorates no links. This was not compared with the original.
- **Encoded parameter names**: `redaction` and `ads_data_redaction` also cover parameters whose names are percent-encoded, such as `%65mail`. This was not compared with the original.
- **Redaction**: `redaction` also covers the members of lists, items, user properties, parameters that start with `_` and fields such as `traffic_type`. This was not compared with the original.
- **Late refusals**: what waits is described again before it leaves. A conversion or lead whose contact details were being hashed and a visit that waits for the end of the task report the consent of that moment, and a refused visit carries no identifiers. The original sends such a visit with the `auid` and consent from before the refusal. A number request also reports what the visitor has refused since the config command. The original repeats its first address with the consent it had then.
- **Dropped hits**: user properties of Analytics hits that a refusal drops are sent again with a later hit.
- **Replaced defaults**: a consent default without `wait_for_update` that replaces one with it lets waiting events go at once. The original lets them go with the next command.
- **Withdrawal**: events that `consent(false)` or `dispose()` cancels still run their `event_callback`, and a waiting `flush()` ends.
- **Secret fields**: contact detection takes no email address from a field for a password, a code or a card. This was not compared with the original.
- **Site paths**: `server_container_url` and `transport_url` also take a path of your site, such as `/metrics` or `/`. The original puts `https://` before any text without a scheme.
- **Account settings** come from your options and not from Google. Settings that Google changes later need a change in your code.
- **Denied `ad_user_data`**: the original keeps back what the page supplies, but an Analytics property still sends the hashed email address that its automatic search finds, and marks the hit with `ec_mode`. This package sends neither.
- **Contact detection**: Google has switches that read shadow roots and structured data. They are off in the pinned scripts, and this package has neither.
- **Random rollouts**: Google turns some behavior on for a part of all visits. The recordings switch them off, and so does this package. One of them sends phone numbers and addresses found on the page of an Analytics property only when Google allows it.
- **`limited_ads`**: the original adds `limited_ads=1` to some requests when an internal switch is on and the matching consent is denied. None of the recorded pages turned the switch on, so this package does not send it.
- **`gtag("policy", …)`** is ignored, because there are no custom templates to restrict.
- **Globals**: only the parts of `google_tag_manager` and `google_tag_data` that this page names are present. The internal registers of Google's scripts are not.
- **Destinations**: `UA-`, `HA-` and `GF-` IDs are ignored. The pinned scripts know these prefixes but contain no code for them. `S-` IDs are ignored too. They send Analytics hits in an encoded form to a server container, are not documented by Google, and could not be recorded without such a container.
- **Phone numbers after a refusal**: a forwarding number that arrives after `ad_storage` was denied is neither shown nor saved. This was not compared with the original.
- **Phone numbers**: the debug window (`_goog_wcc_debug`) and the globals `_googWcmImpl`, `_gaPhoneImpl` and `google_replace_number` are not included. They belong to the older stand-alone call snippet, which loads its own script and does not use `gtag`. The refresh and the return to the original number after three hours follow the script but were not recorded.
- **Transport**: the original loads the answers of some conversion and remarketing requests as scripts and sends a few hits as images. This package sends the same requests with `fetch` and runs nothing that comes back. The exception is a Floodlight activity with `allow_custom_scripts: true`: it opens Google's page in a hidden, sandboxed frame on Google's own origin, where the scripts of your account run as you asked. Hits of a closing page leave with a beacon instead of `fetch` with `keepalive`.
- **Protected Audience** is not part of the pinned scripts, so there is nothing to match.
- **Attribution Reporting**: the original marks some requests for this browser interface and reports in `are` whether the browser has it. Chrome is retiring the interface, so this package does neither.
- **Service worker**: the original can open a page of `www.googletagmanager.com` in a frame and send hits through its service worker. A worker needs a script from Google's or your server container's origin, and this package loads no remote code. It sends the same hits from the page. For a server container it opens the same page as the original, but in a sandbox that runs no script.
- **Restored pages**: the original has a page view for pages from the back/forward cache behind a Google switch that is off. This package has none.
- **Diagnostics**: sampled error and usage reports to Google are not sent.
