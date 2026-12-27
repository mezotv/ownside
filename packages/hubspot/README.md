# @ownside/hubspot

An experimental, independent implementation of the [HubSpot tracking code](https://developers.hubspot.com/docs/api-reference/latest/events/tracking-code/overview) and of the scripts that it loads: analytics, cookie banner, ads, collected forms, calls to action, surveys, chat and embedded forms. Bundle the ESM package with your application. It loads no remote code into your page.

## Use the event handler

Import `hubspot` from `ownside` and add `hubspot(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. All five standard events are supported. The handler forwards page views. For custom events, include `shareWith: ["hubspot"]` in the declaration.

Create the matching behavioral event in HubSpot. For example, portal `12345` receives `sign_up` as `pe12345_sign_up`. Analytics also needs measurement consent.

## Typed client

```ts
import { createHubSpot } from "@ownside/hubspot";

const client = createHubSpot({
  portalId: 1234567,
  region: "eu1",
  consent: { advertisement: false, analytics: true, functionality: true },
});
client.identify({ email: "sam@example.test" });
client.trackPageView("/pricing");
client.trackEvent({
  name: "pe1234567_demo_requested",
  properties: { plan: "pro" },
});
client.consent({
  advertisement: false,
  analytics: false,
  functionality: false,
});
client.dispose();
```

The client reports the first page view by itself. Set `pageView: false` to prevent that, and call `trackPageView()` for each view of a single-page site. `analytics(…)` and `privacy(…)` run any command of HubSpot's `_hsq` and `_hsp` queues.

## Existing snippets

Keep the queues, remove the script with the ID `hs-script-loader`, and call the installer once.

```ts
import { installHubSpot } from "@ownside/hubspot";

const client = installHubSpot({ portalId: 1234567, forms: true });
window._hsq?.push(["trackPageView"]);
```

The installer runs the commands that wait in `_hsq` and `_hsp`, and adds the globals of the parts that you turn on. A second call returns the same client. `dispose()` removes elements, listeners and timers, and gives the globals back. HubSpot's own script and this package each notice when the other already runs.

HubSpot's loader asks the account which parts to show. Here you choose them:

| Option | What it does | Globals | Consent |
| --- | --- | --- | --- |
| (always) | Page views, events, contacts and clicks | `_hsq` | analytics |
| `analytics` | Settings of the account's tracking code, as `_hsq` commands | `_hsq` | analytics |
| `banner` | Settings of the account's cookie banner, as `_hsp` commands | `_hsp`, `hsCookieBanner` | none |
| `ads` | Pixels that the account manages in HubSpot | `PIXELS_RAN` | advertisement |
| `callsToAction` | Dialogs, banners, buttons and content in the page | `HubSpotCallsToActions` | analytics |
| `chat` | The chat | `HubSpotConversations` | functionality |
| `collectedForms` | Sends the answers of forms that HubSpot does not own |  | analytics |
| `forms` | Forms that the account built in HubSpot | `hbspt.forms`, `HubSpotForms` | functionality |
| `surveys` | Feedback surveys | `hsFeedback` | analytics |

**Settings of your account.** HubSpot writes some settings into the scripts that it serves to each account. Move them here:

- `cookieDomain: "example.com"` shares visitors between your subdomains. **Set it if HubSpot already runs on your site.** Without it, new cookies stay on one host, and older ones of the whole domain are still read first, so visit counts stand still.
- `analytics: [["enableAutomaticLinker"]]` passes visitors on to your other domains. It needs `fingerprint` and one `addHashedCookieDomain` command for each domain.
- `analytics: [["trackClick", "#buy", "pe1234567_buy"]]` reports a click event that you set up in HubSpot.

## Consent and data

- **With `consent`, HubSpot's banner stays off** and your own choice applies. Call `client.consent()` when it changes. The choice wins over a grant that HubSpot stored before or that still waits in `_hsp`.
- **Starting with a refusal sends, stores and deletes nothing.** Cookies of earlier visits stay, and no request carries them. An explicit refusal does delete: `client.consent()` or a command, also if nothing was permitted on this page. It removes HubSpot's cookies from this host and the domains above it, the chat's cookies, saved form answers, frames and forms, and it takes the visitor ID out of links. An opt-out (`__hs_do_not_track`) stays, because it is an objection. `dispose()` leaves cookies and saved answers, but clears the links. Links in open shadow roots are cleaned too. Copies in closed shadow roots, or that the page has not inserted, keep the ID.
- Another consent tool may use the `_hsp` queue. `setHubSpotConsent` has the same effect as `client.consent()`: it closes HubSpot's banner, and the banner's settings no longer decide. `revokeCookieConsent` refuses everything. After it, a banner that asks first may still ask, but nothing is permitted without an answer. What a page kept from the package, such as `HubSpotConversations`, then sends and shows nothing.
- **The latest choice applies**, also if your code makes it inside a callback such as `addPrivacyConsentListener`, `hsConversationsOnReady` or `fingerprint`.
- After `dispose()`, a refusal through `client.consent()` or `client.privacy()` still deletes. The page's own `_hsp` is a plain array again by then, so nobody hears a command in it.
- Without `consent`, the settings in `banner` decide, as they do for HubSpot. An account without a banner permits everything. If the page sets `disableHubSpotCookieBanner` and passes no choice, nothing is sent until one arrives.
- **Before a visitor answers a banner that asks first**, and with the setting for no cookies, only the visitor ID is removed. Chat cookies and saved form answers stay, and so do the `_ga_…` cookies of Google Analytics, which HubSpot removes at once. They go when the visitor declines a banner that asks first. Without the `consent` option, a start also removes two cookies that HubSpot has retired, `__hs_opt_out` and `__hs_initial_opt_in`. When the visitor declines, or the browser sends an objection that the banner respects, everything goes.
- Page views, events and `identify()` from the time of a refusal are dropped, also if the visitor agrees later. Those that wait for a first choice are kept.
- After a full refusal the package does not ask HubSpot for the visitor's location, and does not report that a location from `setGeoLocation` lacks a country or a state. Google's consent mode then hears the refusal in every country.
- **Nothing is sent before analytics is permitted.** HubSpot sends page views without cookies before and despite a refusal. Set `cookieless: true` for that behavior.
- Page views carry the address, title, referrer, screen size, language and a visitor ID. The ID stays in `hubspotutk` and `__hstc` for six months. `__hssc` counts a visit.
- `identify()` sends the values as readable text.
- Forms and the chat work with consent for functionality alone. They then leave out the visitor ID.
- The history that decides how often a call to action appears contains no visitor ID, and stays in the browser after a refusal.
- If the account lets visitors resume a form of the newer editor, their answers stay in the page's local storage under `hs-form-resume:` and the account number. A refusal of functionality deletes them, also those of earlier visits. The original keeps them in the storage of its frame, whatever the visitor chooses. `dispose()` leaves them.
- If the account measures sessions in newer forms, HubSpot hears which questions a visitor used and for how long, but not the answers. This needs consent for analytics.
- The banner counts how often it is seen and used. These counts carry no visitor ID.
- HubSpot recognizes a browser by its features (`__hsfp`). This package does not. Return an ID from `fingerprint` if visitors move between several sites of the account.

## Optional features

**Ads.** The package fetches the list of pixels as data and prepares the queue of each network. Start the package of the network in `start`:

```ts
installHubSpot({
  portalId: 1234567,
  ads: {
    async start(network, pixels) {
      if (network === "FACEBOOK") {
        const { installMetaPixel } = await import("@ownside/meta");
        installMetaPixel();
      }
    },
  },
});
```

A withdrawal tells the networks. LinkedIn and Reddit have no switch, so the page then reloads.

**Forms.** Use HubSpot's snippet without its script, or the client:

```ts
installHubSpot({ portalId: 1234567, forms: true });
hbspt.forms.create({
  portalId: 1234567,
  formId: "00000000-0000-0000-0000-000000000000",
  target: "#form",
  onFormSubmitted: () => showThanks(),
});
```

The options, events, page messages and class names are HubSpot's. Forms of the newer editor need only their element, without HubSpot's script:

```html
<div
  class="hs-form-frame"
  data-region="na1"
  data-form-id="00000000-0000-0000-0000-000000000000"
  data-portal-id="1234567"
></div>
```

They appear in a frame, tell the page about `hs-form-event:on-ready` and the other events, and answer through `HubSpotFormsV4`. Elements with the class `hbspt-form-container`, `data-portalid` and `data-formid` become forms too. For forms with a captcha, load Google's script yourself and return its token from `forms.captcha`. This works for both editors. Without it HubSpot's server decides whether it accepts the answers.

**Chat, calls to action and surveys.** HubSpot hosts their content, and the package shows it in frames with HubSpot's origin. Your content policy must permit these frames. Pass `chat: { loadImmediately: false }` to wait for `HubSpotConversations.widget.load()`.

**Collected forms.** This reads what visitors enter, so it needs a part of the page: `collectedForms: { scope: document.querySelector("#signup") }`. It leaves out passwords, also while the page shows them as plain text, does not send a form that asks for a payment card, and skips forms with the class `hs-do-not-collect`.

**Fonts.** `webFonts: true` loads the fonts of the banner and of forms from Google.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) compare this package with these files, retrieved on 24 December 2026. HubSpot does not number the releases of its tracking code. The cases use its sample account 53 with synthetic settings.

| Script | SHA-256 |
| --- | --- |
| Loader | `ab2ef95c73b255cfa65721860172090f73146c68d79d81d0a3f149094043bb25` |
| Analytics | `b279f225065932aa7ffe61c21bd7fb33b3c7317a9b07b3dc05ad02dd519ac0f4` |
| Ads pixel | `e77edd6f1ce00c84ae03d3ade18f72741134fc8077cca57df479c9dc20bb4102` |
| Banner | `c6bb8572333bd7a65ab3532f27b90d80fa40e0f2f884f049c63a34e99ca47311` |
| Collected forms | `9b58944b2a0bdd5211fdf832f7e36b7136757a557320ebae8f9f1d8e99bc9f46` |
| Web interactives | `3c822ccb510c9563ccb5ef00f7350d36677aa3cf2da632dbb961338d0b0f626c` |
| Feedback | `1a48b52bbe5a4e567ae686f792b0a1ca06f58a843b17957e655584967025a237` |
| Conversations | `2898cecdbd1c584e4764114ddb0cde42b0eb81e173d2c21fb50ba04e1b7a2739` |
| Forms v2 | `a197fe1404d5b9944fd0660049ca38178037626f0b8a4afcb294936e181239ce` |
| Newer forms, page script | `01f2b27ed4542d0ac9f125604a701ea3a44bddb0df83902d3a8db96245a6f8e6` |
| Newer forms, frame | `ce26ed97e1fd64ebd1016299892c315e8e24e9e0618a789426d069a454a5d110` |
| Newer forms, frame container | `0a5483031165ed4042b2483f38bf460ca242511a8ddd5b07177068b1c4196c14` |
| Newer forms, application 1.7176 | `db01a9ceccc48656be3ec16ac9d0931be56985f7c85295987d7e04f79a4d6417` |
| Newer forms, calendar | `4aa5a3ad905d0985db52dfd7dc6757bfe99b732274fb74e75452c1c40c62aebb` |

The browser tests intercept all traffic and mask generated IDs, times and device values. The cases set `cookieless: true`, because HubSpot has no stricter mode.

Not included, because the account or HubSpot's servers provide it:

- JavaScript that an account adds to its tracking code. Use `_hsq.push((tracker, helpers) => …)`.
- The content of chats, surveys and calls to action, attribution, and the checks of submitted forms.
- Google's captcha and the scripts of ad networks. See `forms.captcha` and `ads.start`.

Not included, because visitors never meet it:

- Editors and previews for customers: the events visualizer, previews of forms and surveys, template and screenshot pages of calls to action, `hs_debug_interactive`, and the modes for HubSpot's own app and test servers.
- Speed reports and debug notes to HubSpot. With consent for analytics, the tracker does report errors in queue commands, with message and stack, as the original does. `hs_context` has no `_debug_embedLogLines`. `diagnostics: true` keeps the two notes for HubSpot's support staff.
- `embedHubSpotScript`, which loads remote code.
- Pages within a form of version 2. Its submit button ignores the pages, so the original never shows more than the first.

Known differences in general:

- The code, CSS, icons, animations, country names and most texts are independent, so appearance and wording differ. A few short labels that the cases compare are HubSpot's own, such as the names of the calendar's buttons, and so are some style rules with a single declaration for HubSpot's class names. The cases compare structure, state, requests and events.
- `srcdoc` content of calls to action runs in a sandbox without access to your page, and account HTML loses scripts and event handlers.
- Visitors on other sites of the account are recognized only with `fingerprint`.
- If several choices wait in `_hsp`, only the last one counts. Refusals among them still delete. The original applies them in turn.
- Functions in `_hsq` find no `showTargetedElements`, `hideTargetedElements`, `hasTrackingGate` or `getPageDiagnostics` on the tracker. Their second argument has only `find` and `utils`.
- `ads` does not set `window.enabledEventSettings`.
- Collected forms with a card number are not sent when `cc-number` is one of several words in `autocomplete`. HubSpot compares the whole attribute.
- Collected forms leave out more secrets than HubSpot, which compares only the whole label and name: also names such as `user[password]`, and fields that `autocomplete` marks as a password.

Known differences of calls to action, chat and surveys:

- Links to `#…`, `mailto:` and `tel:` get no tracking parameters, and relative links stay relative. Adjacent `@media` blocks are all decided.
- An unreadable link of a call to action is ignored. The original stops. A call to action opens only web, `mailto:`, `sms:` and `tel:` addresses, so that its content cannot run code in your page.
- Messages that open a call to action or count the conversion of a form count only from your page, from HubSpot's own pages, from sites of your account on `hs-sites.com`, and, for opening, from the frames of calls to action. The original accepts them from any window, so any embedded site could send them.
- The chat can load again after a failed request. Its frame may ask only for addresses below `/_hcms/` on your site.
- `avoidInlineStyles` uses an adopted style sheet in place of HubSpot's remote one.
- `renderSurvey()` shows the survey that `loadConfigOnly()` fetched. Messages of surveys count only from their own frame.

Known differences of forms:

- `isEnterSubmitDisabled` and `.hbspt-form-container` work. In the original, a mistake prevents both.
- After "Not you?", the fields are checked again.
- Redirects go only to `http:` and `https:` addresses. Added parameters stand before the fragment.
- A mistake in one listener does not stop other events. Ready events come one task after drawing, so listeners that you add after `create()` hear them.
- The arrow keys move the date. A number with limits names a wrong format once rather than twice. `numColumns` gives the class `inline-list-2` rather than a broken name.
- Fonts are requested by the first name of a list. The original asks for the whole list, which Google refuses.
- The region of the client applies to forms that name none.
- Error counts cover answers of HubSpot's server and mistakes while drawing, but not errors that the page passes to `setError()`.

Known differences of forms from the newer editor:

- Their frame has no address of its own. It belongs to your page, so your content policy applies to it, and `iframe.src` is empty.
- Elements with the class `hs-form-html` show the form in a frame. HubSpot fills them with HTML and scripts from its server, and uses a frame only when that fails. Styles of your page therefore do not reach these forms.
- Containers count at any depth of an added element. The original looks five levels deep.
- If the server refuses an answer while the form still checks it, the server's problem stays. In the original, the check can remove it.
- Nothing is reported about errors and loading speed. `hs_context` has no `__INTERNAL_PERFORMANCE__`.
- Session reports measure the drawing of this package, name release `static-1.7176`, and end without a report on `dispose()` or a refusal.
- "Subscribe again" emails name your page. The original names its frame.
- Icons and the names of countries are independent. The calendar opens without fading.
- The logo of the captcha note comes from Google only where the note shows, and the note uses a font of the system.

Real accounts, attribution and delivery to HubSpot were not tested. Test them before production use.
