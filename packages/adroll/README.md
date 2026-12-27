# @ownside/adroll

An experimental, independent implementation of the [AdRoll Pixel](https://help.adroll.com/) (version 2). Bundle the ESM package with your application. It loads no remote code and sends its requests to `d.adroll.com`.

## Use the event handler

Import `adroll` from `ownside` and add `adroll(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent.

`add_to_cart` becomes `addToCart`. The handler forwards page views. For custom events, include `shareWith: ["adroll"]` in the declaration.

## Typed client

Create the client after the visitor grants permission.

```ts
import { createAdroll } from "@ownside/adroll";

const client = createAdroll({
  advertiserId: "ABCDEFGHIJ1234567890KL",
  pixelId: "MNOPQRSTUV1234567890WX",
  cookieMatch: ["g", "index"],
});
client.pageView();
client.event("purchase", {
  order_id: "order-123",
  conversion_value: 42.5,
  currency: "USD",
  products: [{ product_id: "sku-42", quantity: 1 }],
});
await client.flush();
```

The product events are `productView`, `productListView`, `addToCart`, `cartView` and `purchase`. Other names are custom events. `setProperties()` adds attributes to all later events. `identify()` sends an address, a user ID and attributes. `identifyEmail()` sends only digests of the address. `dispose()` removes listeners, timers and globals.

## Existing snippets

Keep `adroll_adv_id`, `adroll_pix_id` and the `adroll` queue, remove the script loader and call the installer once.

```ts
import { installAdroll } from "@ownside/adroll";

const { adroll, flush } = installAdroll();
adroll.track?.("addToCart", { products: [{ product_id: "sku-42" }] });
await flush();
```

The installer runs the queued commands and gives the queue its methods. It also provides the functions of `window.__adroll` that sites and AdRoll's shop integrations call. Without a queue it sends a page view. Set `trackPageView: false` to prevent that. Version 1 globals such as `adroll_custom_data` work when `__adroll_v1_to_v2_shim` is true.

The published script contains your account's settings, so pass them as options:

| Option | Setting in the published script |
| --- | --- |
| `cookieMatch` | The partner codes in its `/cm/…/out` addresses |
| `productRules` | `adroll_rollcrawl_opts` |
| `forms.fields`, `forms.providers` | `adroll_form_fields`, `adroll_third_party_forms` |
| `emailCapture` | Whether it loads `sendrolling.js` |
| `crossDevice` | `adroll_sendrolling_cross_device` |
| `includedAdvertisers` | `adroll_inc_ids` |

## Data and consent

- Consent defaults to granted. With `consent: false` nothing is sent or stored, and commands are dropped. That start means that the visitor has not answered yet and deletes nothing. `setConsent(false)` deletes AdRoll's cookies and storage entries, including those of earlier visits, also if consent was never granted on this page.
- The original asks AdRoll's server for consent and geography before it starts. Browsers can only load that answer as a script, so this package does not request it by default. Pass what you know in `consentDecision`, or set `consentServer` to a proxy for `https://d.adroll.com` on your site. The proxy must pass on the query, the `Cookie` header and the visitor's address. The answer is read as text, and only its JSON arguments are used.
- When the answer leaves the decision open, tracking waits and `onConsentNeeded` runs. Call `applyConsent()` with the visitor's choice, or let AdRoll's banner ask. A refusal stops the pixel, deletes its identifiers, cancels tracking requests and drops later commands. Commands from before the first answer wait for a grant. Only the banner, the consent platform and the recorded choice stay, so the visitor can change it. A later grant starts the pixel again.
- The installer provides `__tcfapi`, `__gpp` and the retired `__cmp` from AdRoll's consent record if the page has no consent platform. Set `consentPlatform: false` to prevent that. It pushes the consent state to `dataLayer`.
- Every request contains the page address and a first-party visitor ID. Card numbers in the address are replaced, but email addresses are not. The ID stays in `__adroll_fpc` for a year. `__ar_v4` counts visits, and session storage holds the request parameters.
- **`identify()` sends the address as readable text** in an encoded parameter, next to its digests. The `email` attribute of a form does the same.
- Each partner code in `cookieMatch` lets that advertising company match the visitor. If the decision names individual partners, such as `{ a: true, g: false }`, only partners with the value `true` are matched. A later decision can add partners.

## Consent banner

With `consentServer`, `installAdroll()` shows a local version of AdRoll's consent banner when the answer asks for it. Set `consentBanner: false` to use your own. For the typed client it is off by default.

The visitor can allow or decline everything, or choose purposes and companies in the settings. The choice goes to `/consent/write` on your `consentServer`, and the answer becomes the new decision. A refusal counts at once, also if no answer arrives. After a choice, an icon in the corner opens the banner again. The banner does not reopen by itself for a day.

- The code, the texts and the list of companies load with a local `import()` only when the banner is needed. Your bundler must support dynamic imports.
- The banner speaks German, English, Spanish, French, Italian, Dutch and Portuguese. It follows the browser, or `__adroll_consent_locale`.
- Its element IDs and most class names are AdRoll's, so existing styles and scripts can find them.
- **The banner contacts AdRoll before the visitor decides.** It loads the AdRoll logo from `s.adroll.com` and reports each click to `d.adroll.com/consent/hod`, as the original does.
- The company details come from version 182 of the IAB's vendor list, the one that the original contains. They do not update by themselves.

## Optional features

**Forms.** Nothing is read unless you set a scope. `fields` reads the fields that its rules name, and `providers` reads HubSpot, Mailchimp and Marketo forms. Both send the values as readable text when the visitor submits. `emailCapture` sends digests of addresses in any submitted form in its scope, and identifies the customer of a Shopify checkout.

```ts
installAdroll({
  emailCapture: { scope: "#newsletter" },
  forms: {
    scope: "main",
    fields: { "input#email": { type: "email", auth: 1 } },
    providers: { MARKETO: { marketingConsent: true } },
  },
});
```

**Page content.** `pageContent` sends the HTML of an element once a day, without scripts, styles and card numbers.

**Interactions.** The original starts a copy of Microsoft Clarity. `interactions` receives the project ID and an `upload` function. Connect them to a recorder such as `@ownside/clarity`.

**Partner ID.** `thirdPartyId` receives the address of 33Across for visitors in the United States outside California. Return the ID, or null. The pixel waits one second at most.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin the script that AdRoll published for the account in Inth's documentation, retrieved on 24 December 2026. AdRoll builds this file for each account and does not number its releases. The browser tests intercept all traffic, use synthetic account answers, and normalize times, random numbers and generated IDs. The script always names its own account in partner match requests, so the tests replace that ID.

Not included:

- The opt-out banner and the stricter California rule, which run only on NextRoll's own sites.
- Facebook, LinkedIn and Drift snippets and URL rules for audiences. AdRoll generates them as code for each account. Use `registerDynoCallback`, `registerTrackCallback` and the packages of those vendors.
- `nrpa.js`, a debugging tool for AdRoll's dashboard, and `bounce.js`, which does nothing in Safari 12 and later.
- The `fpidexp` experiment, which restores a deleted visitor ID from other storage.
- `gpp_encode_string`, which only takes objects of AdRoll's internal GPP classes, and the polyfills, loggers and form internals of `__adroll` (`jsonParse`, `log`, `listenToEvent`, `tpc_callback`, names that start with an underscore). Pages have browser functions for these.
- `add_script_element` and `call_consent_check`, because they load remote code.
- The banner's variant for AdRoll's own consent page (`__adroll_static_consent_page`), and the cookie `__adroll_bounced3`, which it writes in Safari but never uses.

Known differences:

- CSRF tokens of the site are never read. The original reads every field that an account rule selects.
- The original adds the text after `#_ar_gdpr=` to the consent request as it is, so a link can add parameters. This package keeps it in one parameter.
- Fields whose name, ID or `autocomplete` names a password are never read, also while the page shows them as text. The original goes by the type of the field and by names for card numbers.
- Card fields in the page address are also redacted when their names are percent-encoded, such as `cc%5Fnumber`. The original compares names as they are written.
- After a refusal, the original keeps its visitor cookies and still sends `identify()`, forms and reports about the page. This package stops all of that.
- The original requests every partner match once AdRoll itself is allowed, even for partners that the visitor refused. This package skips partners that the decision refuses or does not name, also in `imgRequest`. AdRoll's list of partners lacks the code `b_s`, so it follows `b`. That is an assumption based on the name. The reference cases refuse only partners without a match request; unit tests cover the others.
- The original asks 33Across for an ID without checking for a refusal of partners. AdRoll's list has no name for 33Across, so this package skips it, and drops an ID that it already has, when the decision names individual partners. Add `"33across": true` to the decision to allow it.
- The original waits for AdRoll's answer before a choice in the banner counts. Without an answer it goes on tracking. This package applies a refusal, or the partners that a selection leaves out, before the answer. Only an answer that also refuses can change it. Permissions that the choice adds wait for the answer, and an answer to an earlier request cannot undo a newer choice.
- If AdRoll never answered a refusal, `__adroll_consent_params` keeps it. The next page then refuses too and sends the choice again, although AdRoll still reports the earlier grant.
- Other frames can use the TCF functions through messages, as in the original. There, any frame can remove any listener. Here, a frame can remove only the listeners that it added.
- After a refusal, the original keeps the partner ID in `adroll_tpc` for later requests. This package deletes it.
- The banner has its own design and wording. The names and descriptions of purposes are the official IAB texts. Cases compare its state, switches, company list, links and requests, not its appearance.
- With `adroll_fpconsent`, the original's banner loses the visitor's choice and sends only `0=1`. This package sends the choice.
- A consent platform in a parent frame is asked in the standard TCF message format as well as in AdRoll's, which lacks the `__tcfapiCall` wrapper. Only replies from that frame are accepted. As in the original, it is asked only for Shopify's custom consent. The case holds the locator frame in the page itself, so a real parent frame was not tested.
- `imgRequest` does not return the image element.
- An address over 2000 characters is sent again without the visit history. The original builds an invalid address.
- Publisher restrictions and section ranges in consent strings are read as the IAB defines them.
- `identifyEmail` is not repeated when a decision changes.
- Product rules use `querySelector`. The original also tries jQuery and similar libraries.
- Audience rules, matching and attribution happen on AdRoll's servers and were not tested.
