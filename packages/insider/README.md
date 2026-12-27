# @ownside/insider

An experimental, independent implementation of the [Insider web tag](https://academy.insiderone.com/docs/web-sdk). It reports page views, shop events and orders, keeps the visitor's profile, and shows on-site campaigns. Bundle the ESM package with your application. It runs none of Insider's scripts in your page.

Insider generates one `ins.js` for each account. That file contains the account's settings, campaigns and custom code, and leaves out features that the account has not switched on. This package contains the features. You pass the account's part as typed data.

## Use the event handler

Import `insider` from `ownside` and add `insider(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. All five standard events keep their names. For custom events, include `shareWith: ["insider"]` in the declaration.

## Typed client

Create the client in a browser after the visitor agrees. The partner name and ID are in your tag address, `https://<name>.api.useinsider.com/ins.js?id=<ID>`.

```ts
import { createInsider } from "@ownside/insider";

const client = createInsider({
  partner: {
    pId: 10001234,
    pName: "example",
    siteUrl: "https://shop.example.com/",
  },
});
client.push(
  { type: "user", value: { email: "ada@example.com", gdpr_optin: true } },
  { type: "currency", value: "USD" },
  {
    type: "product",
    value: { id: "42", name: "Shoe", unit_price: 90, unit_sale_price: 75 },
  },
  { type: "init" }
);
client.track([{ event_name: "signed_up", event_params: { plan: "pro" } }]);
await client.flush();
```

`push()` takes the commands of `window.InsiderQueue`. Describe the visitor and the page, then end with `init`, which reports the page. Do this again for each page of a single-page site.

- `stockOut()`, `patchProducts()` and `upsertContent()` change Insider's catalog.
- `eureka` gets results from Insider's search and reports what visitors do with them. It needs the `eureka` option.
- `on()` listens for one of Insider's events, for example `campaign:interaction`. As in the original, only the first listener of a name counts.
- `userId()` and `sessionId()` return Insider's IDs. `dispose()` stops all work.

## Existing snippets

Remove the `ins.js` script and call the installer once.

```ts
import { installInsider } from "@ownside/insider";

window.InsiderQueue = window.InsiderQueue || [];
window.InsiderQueue.push({ type: "home" }, { type: "init" });

const installation = installInsider({
  partner: {
    inioa: true,
    pId: 10001234,
    pName: "example",
    siteUrl: "https://shop.example.com/",
  },
});
window.Insider.track("events", [{ event_name: "signed_up" }]);
installation.consent(false);
installation.dispose();
```

With `inioa: true`, the tag waits for `init` in `window.InsiderQueue`. Without it, the tag starts at once and reads `window.insider_object`. `window.insiderFlow` is respected. A second call returns the current installation.

## Configuration

The options use Insider's own names where the account file has them.

| Option | Content |
| --- | --- |
| `partner` | The account, delays, shared storage, profile matching (`unification`, on by default), single-page restarts |
| `misc` | Currencies, languages, custom segments, Google Analytics |
| `predictive` | Attributes and page events for the profile |
| `rules` | Functions that read the page: currency, language, products, page type, campaign conditions |
| `campaigns`, `campaignBuilders` | Campaigns by type, their variations and opt-in settings |
| `webPush` | Notification settings, or `false` |
| `eureka` | Insider's search, with the account's `authToken` |
| `analytics` | `"classic"` or `"v2"`, the two ways to copy logs to Google Analytics |
| `features` | Turn off product statistics or purchase likelihood if your account's file has no such requests |
| `phoneNumbers` | How forms check and format phone numbers |

Accounts store some of these as code. The package never downloads or evaluates code. Pass functions instead:

```ts
createInsider({
  partner,
  rules: {
    system: { getLang: () => document.documentElement.lang },
    campaign: { 7: { test: () => location.pathname.startsWith("/shoes") } },
  },
  siteCode: () => document.body.classList.add("with-insider"),
});
```

`siteCode` replaces the code that an account runs on every page. `run` on a campaign replaces the campaign's own code. Rules that you leave out read the visitor and the page from the commands.

## Campaigns

- **Page changes**: styles, text, HTML, images, attributes, copies of elements and slider pictures.
- **Templates**: overlays, bars and notifications with several pages, questions, lead forms, opt-ins, wheels, gifts, coupons, polls and recommended products. Both style sheets of the original are part of the package. Forms have country lists, and layouts exist for phones, tablets and computers.
- **Conditions**: segments, schedules, languages, devices, scrolling, exit intent, delays, frequency limits, control groups and journeys.
- **Messages**: clicks and sales from web push, email, WhatsApp and text messages count for their campaigns.

HTML from campaigns is cleaned first. Scripts and inline handlers such as `onclick` are removed. Pictures, fonts and recommended products still come from the addresses that a campaign names.

## Data and consent

- Consent defaults to granted. Pass `consent: false` to send and store nothing until `consent(true)`. Withdrawal cancels requests, stops all work and deletes stored data, as described below. The typed client drops commands and events made without consent. The installer drops events and cart changes, also those that still wait when consent is withdrawn, but keeps the commands that describe the visitor and the page, and reports that page after a grant. If a page was already described, it starts again after a renewed consent.
- `consentFlow` is Insider's finer choice: 1 for essential features, 2 for analytics and 3 for everything. In flow 1, no page view is sent and no visitor ID is stored.
- A visitor with `gdpr_optin: false` sends one request that says so, and the tag does not start. Use `consent: false` to send nothing at all.
- The visitor ID, profile, cart, orders and segments are kept in the page's storage under names that start with `ins-` or `sp-camp-`, and a few others such as `spUID`. Two IndexedDB databases hold campaign history and web push data. Insider's service worker writes to the second one too. `partner.we` shares them between sites through a hidden page on Insider's domain.
- `consent(false)` deletes this data, also what earlier visits left and also if consent was never granted on this page. `consent: false` at the start means that the visitor has not answered yet and deletes nothing. A denial removes the entries in local and session storage and both databases. Two entries that record a refusal stay: `INSOPTOUT` and `ins-disable-sentinel-errors`. The browser keeps its push subscription and permission. With `partner.we`, a copy stays on Insider's domain, and a later grant can read it back. Deleting that copy would mean loading Insider's page without consent. `dispose()` is not a denial and keeps stored data.
- Page views carry the page address, the products and what you say about the visitor. The email address, phone number and other identifiers of the `user` command are sent to find a known profile. Set `partner.unification: false` to stop that. The `user` command then has no effect on the profile. Lead forms send what the visitor enters.
- Failures inside the tag are reported to `sentinel.api.useinsider.com`. Set `partner.sentinelEnabled: false` to stop that.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin two account files with SDK 2.4.7 and the shared files `info.js`, `ins-welcome-message.js`, `info.min.css` and `responsive-layout.min.css`, as served in December 2026. The browser tests intercept all traffic and use synthetic accounts. No live account was tested.

Placeholder accounts came first: `c15t` and `yourpartner` with ID `123456`, and `acmestore` with `10001234`. Insider serves an empty page for each. The references are therefore the files of Insider's own sites, `useinsidercom` (10000322) and `insideracademy` (10002633). The cases leave the runtime of both unchanged and replace the account's settings, campaigns and code with synthetic ones.

### Never compared

Neither file contains these parts, so nothing here claims parity for them.

- **The `InsiderQueue` handler**, which is how most current sites describe a page. It is written from Insider's integration guide. The cases start where the handler hands over to the runtime. As the guide describes, `cart` updates the stored cart before any page type, and an event with a text of more than 50,000 characters is dropped. That `purchase` stores its products and prices first is inferred, because the runtime alone would report them as zero.
- `patchProducts()` and `upsertContent()`. They are written from constants in the files.
- The call of `window.insPageShow` after `checkCampaignHistory`.
- The copy button of templates whose code brings its own clipboard library.
- Logs of Insider's own search pop-up. It never shows in either file, and `isOnControlGroup()` is always `false`.

### Not covered

These parts are empty in both files, so their behavior is unknown and they are missing here:

- Commands that add to or remove from object attributes of the visitor. The handler has error messages for them. Such values are passed on as they are.
- Matching by attributes in `user.custom` that the account marks as identifiers. Pass them with `set_custom_identifier` or `custom_identifiers`.
- The seven types of campaign goals. Only the format of their log is known.
- Page counters such as `setPageVisit` and `setTimeOnSite`.
- Dialogs that ask for push permission, pushes after a trigger or a conversion, and the notification center.
- Smart recommender campaigns, versus campaigns and banner management.
- The page changes `changedImage`, `rearrange`, `moveElement`, `editHyperLink`, `makeHyperLink`, `category` and `dynamic-category`.
- The conditions `url` and `element` for single-page restarts. `listenUrlChange` works.

These are left out on purpose:

- Editors, wizards, the inspector, test mode and the action builder, which load remote code. The coupon assistant is only a stub in the original.
- Most of `info.js` is the public library `libphonenumber-js`. The package checks only the length of a phone number, writes it with its country code, and shows no example numbers. Pass such a library through `phoneNumbers` for the original's checks. The `is_test_carrier_service` switch is missing too.
- Code that Insider stores for an account or a template. Use `rules`, `siteCode` and `run`. The helpers for such code are not exposed: `spApi`, `sQuery`, `pm`, `partner_site`, `partnerName`, `Insider.__external`, `Insider.campaign.info`, `ajaxListener`, `parsePrice`, `sendCustomGoal`, `mergeDuplicateProducts` and `compareProductListWithPrevious`.

### Differences

- An opt-out link (`?INSOPTOUT`) stops the tag at once. It sends only the opt-out itself, and only for a visitor whom Insider already knows. The original goes on tracking that page. An opt-out that another site shares counts too. Data from earlier visits stays until `consent(false)`. With essential consent only, the opt-out is not stored, but the tag stays stopped on this page.
- After an opt-out, the package no longer opens Insider's shared page. Messages to that page go only to its own origin, where the original allows any.
- Values of `token` in the address of the page are masked wherever it is sent or stored. The original masks them only in some requests.
- Tokens are also masked when the name of the parameter is percent-encoded, such as `%74oken`.
- With `inioa`, the installer creates `window.InsiderQueue` if it is missing and waits for `init`. Both files lack the handler and start without a queue.
- With shared storage, the original also fetches `sw.js` to refresh Insider's service worker. The package does not fetch that code.
- Search requests, and credit for products found with the search, need the `eureka` option. The search token is not built in.
- A search event without products is not sent. The original sends its previous event again. Search events do not change your objects.
- Campaigns cannot change the attributes or the text of `script`, `object`, `embed`, `applet`, `base`, `animate` and `set` elements, the `sandbox` of a frame, or a `meta` element with `http-equiv`. Such a change could start code that the page holds back, for example until the visitor consents. The original makes it.
- Undoing an attribute that did not exist removes it. The original writes the text `undefined`.
- An account attribute whose function fails is reported and left out.
- A broken `webPushId` link is ignored. The original reports a `URIError`. An empty `waId` sends no request, where the original sends one without a key.
- Elements with an account's style rules have no `innerhtml` attribute. The `x-ins-namespace` header of form requests is empty.
- `stockOut()`, `patch()` and `upsert()` return whether the list had entries.
- `Insider.track()` sends in every consent flow, as in the original. The typed `track()` needs full consent.
- `consent`, `flush`, `dispose` and the typed client are additions.
