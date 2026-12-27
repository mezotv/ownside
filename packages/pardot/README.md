# @ownside/pardot

An experimental, independent implementation of [Salesforce Account Engagement tracking](https://help.salesforce.com/s/articleView?id=mktg.pardot_basic_tracking_setup.htm), formerly Pardot. Bundle the ESM package with your application. It covers the consent API (`pdt.js`) and the classic snippet (`pd.js`). The client sends requests to `https://pi.pardot.com/analytics` or your own tracking domain, and loads no remote code.

## Use the event handler

Import `pardot` from `ownside` and add `pardot(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. The handler forwards page views and skips named events.

## Typed client

```ts
import { createPardotTracking } from "@ownside/pardot";

const pardot = createPardotTracking({
  piAId: "123456",
  piCId: "654321",
  piDomain: "go.example.com",
});
pardot.setOptIn(true);
pardot.set("utmCampaign", "spring");
pardot.pageView();
```

The client does not send a page view by itself. Call `pageView` for each page or route. Use `createPardotClassicTracking` for accounts without the consent API. It sends a page view as soon as consent is granted, like `pd.js`.

## Existing snippets

Remove the remote loader and call the installer after the snippet that creates `window.pdt`. Queued commands run in order.

```ts
import { installPardotTracking } from "@ownside/pardot";

installPardotTracking();
window.pdt("create", 123456, 654321, "go.example.com");
window.pdt("sendPageView");
```

All `pdt` commands work: `create`, `set`, `setOptIn`, `sendPageView`, `showConsentBanner`, `hideConsentBanner`, `revokeConsent`, `clearTrackingCookies`, `getTracker` and `pdt((tracker) => …)`. A command with the wrong number of arguments is ignored, as in the original.

For the classic snippet, keep the `piAId`, `piCId` and `piHostname` globals and pass `mode: "classic"`. The installer defines `piTracker`, `piGetCookie`, `piSetCookie` and `piGetParameter`, and reports clicks on links with the `pardotTrackClick` class.

## Data and consent

- `consent` defaults to granted. Pass `consent: false` to send nothing and write no cookie. Withdrawal cancels requests. `consent(false)` deletes the visitor and opt-in cookies of every account on the page, also if consent was never granted. It keeps a stored opt-out (`pi_opt_in…` with the value `false`), which records the visitor's choice, and sends no request. `consent: false` at the start means that the visitor has not answered yet and deletes nothing. Consent applies to one page: pass a withdrawal to every open tab.
- `setOptIn`, `revokeConsent` and `clearTrackingCookies` are Pardot's own controls. `setOptIn(false)` stores the opt-out and deletes the visitor ID. `revokeConsent` also tells Pardot. To record a refusal in Pardot as well, call it and wait for `flush()` before `consent(false)`.
- A page view contains the address, title, referrer, campaign parameters, ad parameters from the address, and the visitor ID with its signature.
- The visitor ID is kept in `visitor_id<account>` cookies for the period that the account sets. The page view is repeated to every tracking domain that the account lists.

## Optional features

- **Consent banner.** The account can return banner HTML. The client removes scripts, handlers and unknown elements, then adds it to the page. Pass `onConsentBanner` to show your own.
- **Olark and Wistia.** If the account enables them, chats and video plays are reported for the `olark`, `wistiaEmbeds` or `wistiaPlaylist` object already on the page. Olark reports contain the visitor's name and email address.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin `pdt.js` and `pd.js` as published on 13 April 2023. The browser tests intercept all traffic, use synthetic account replies and normalize only the time in the click callback name.

Known differences:

- After `setOptIn(false)` or `revokeConsent`, chats and videos are no longer reported. The original continues, with the visitor's name and email address.
- `setOptIn(false)` also deletes the visitor ID and its signature. This is deliberate. The original only stores the choice.
- Classic, Olark and Wistia requests load scripts in the original. This package requests the same URLs as data and never runs the reply. For classic tracking it applies `piSetCookie` calls to Pardot's own cookies and repeats cookie-only requests to other tracking domains. The browser hides replies without CORS headers, so the visitor cookie may not be stored in classic mode. The shape of real classic replies was not tested. Use the consent API where possible.
- Banner HTML runs only `hideConsentBanner` click handlers. Other account JavaScript in the banner does not run.
- Classic click requests encode every parameter. The original leaves some unencoded, which cuts a referrer at its first `&`.
- The original gives Olark operators a link that ends in `visitor_id/undefined`. This package sends no such message.
- A conversion event without an email address omits `email`. The original sends the word `undefined`.
- `piTUrl`, an internal Salesforce development setting, has no effect.
- Consent, `flush` and `dispose` are additions.
