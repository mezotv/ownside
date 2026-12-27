# @ownside/klaviyo

An experimental, independent implementation of Klaviyo's [onsite tracking](https://developers.klaviyo.com/en/docs/javascript_api) and its sign-up forms, product reviews, product recommendations and Customer Hub. Bundle the ESM package with your application. It loads no Klaviyo code. Forms, targeting rules, reviews and products are fetched as data.

## Use the event handler

Import `klaviyo` from `ownside` and add `klaviyo(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. All five standard events keep their names. For custom events, include `shareWith: ["klaviyo"]` in the declaration.

The visitor must already be known. The handler disables anonymous event caching and forms. An unknown visitor produces `send_failed`. The event ID becomes `$event_id` and the amount becomes `$value`.

## Typed client

Create the client in a browser after the visitor agrees. The company ID is the six-character public API key.

```ts
import { createKlaviyo } from "@ownside/klaviyo";

const client = createKlaviyo({ companyId: "AbC123" });
client.identify({ $email: "ada@example.com", $first_name: "Ada" });
client.track("Added to Cart", { $value: 12.5, sku: "42" });
client.trackViewedItem({ ItemId: 42, Title: "Shoe" });
client.openForm("XyZ789");
await client.flush();
```

Klaviyo accepts events only for known visitors. `track()` returns `false` for others, and keeps the event in this browser until an identification or a form names the visitor. `groups(ids)` resolves to the lists and segments that the visitor belongs to. `reset()` forgets the visitor and drops what is still on its way for them. `dispose()` closes every form and stops all requests.

## Existing snippets

Keep the queue from the Klaviyo snippet and remove the remote script. The installer drains `klaviyo`, `_klOnsite` and `_learnq`.

```ts
import { installKlaviyo } from "@ownside/klaviyo";

const installation = installKlaviyo({ companyId: "AbC123" });
void window.klaviyo.track("Viewed Product", { sku: "42" });
installation.consent(false);
installation.dispose();
```

- `klaviyo` and `_klOnsite` support `identify`, `track`, `trackViewedItem`, `account`, `cookieDomain`, `isIdentified`, `cacheEvent`, `sendCachedEvents`, `getGroupMembership`, `openForm`, `setJWTProvider` and `setMarketContext`.
- `_learnq` supports `identify`, `track`, `trackOnce`, `trackViewedItem`, `trackActivity`, `account`, `cookieDomain`, `isIdentified`, `clearIdentity`, `enableAnonymousTracking` and functions. A function gets an object with these methods only.
- With `reviews` on, `klReviewsObject.renderWidgets()` looks for new places.
- Forms report to the page with the `klaviyoForms` event, as in the original.

A second call returns the current installation. The promise of `track` waits until the visitor is known or refuses, so do not await it before other work.

## Data and consent

- Consent defaults to granted. `consent: false` means that the visitor has not decided: nothing is sent, stored or deleted, and a later `consent(true)` continues with the stored visitor.
- `consent(false)` closes the forms, cancels requests and deletes the stored visitor: the cookie, waiting events, viewed items, referrers and IDs. It does so also when consent was never granted on the page. Later calls are dropped and their promises settle. The history of shown and closed forms stays, because it holds no identity. A cookie that your server set through `serverSideCookies` stays too, so remove it there.
- `__kla_id` keeps the visitor's identity. After Klaviyo recognizes a profile, the cookie holds a token in place of the email address and phone number.
- Local storage keeps waiting events, viewed items, referrers (`$referrer`, `$last_referrer`), `kl-uid`, `onsite_client_id`, `extendedIdIdentifiers`, `kl-post-identification-sync`, the account in `__kl_key`, and in `klaviyoOnsite` the forms that the visitor saw, closed or sent. Session storage keeps `_kx`, the count of pages in `klaviyoPagesVisitCountV2`, and form events in `klaviyoFormSubmit` and `klaviyoFormSetting`. Reviews keep hashes of what they already counted in `kl-bloom-local` and `kl-bloom-session`. These hold no identity and stay after a refusal, like the history of the forms.
- Links in Klaviyo messages carry a `_kx` parameter that identifies the recipient. The client uses it to identify the visitor. It also reads `utm_email` and older identity parameters.
- The client tracks no crawlers, but they do get forms. While the `__kla_off` cookie is `true` it sends no events and `track()` returns `false`. Forms still show and send subscriptions. Reviews and recommendations still load, and recommendations still send anonymous counts. A `kl_forms_off` cookie turns off the forms.
- On a Shopify store, the installer waits for Shopify's own consent.

## Optional features

```ts
const client = createKlaviyo({
  companyId: "AbC123",
  cookieDomain: "example.com",
  forms: {
    renderHtml: (node, html) => {
      node.textContent = html;
    },
  },
  identifiers: [{ from: "cookie", key: "customer" }],
  serverSideCookies: { hostname: "k.example.com" },
});
```

- `forms: false` tracks without forms. `forms.renderHtml` draws custom HTML blocks. Without it they are left out, because they can hold scripts.
- `identifiers` names first-party values that your account may use to recognize visitors.
- `serverSideCookies` restores the identity through a host on your own domain. Set `selfHosted: true` if your own server answers instead of a CNAME record.
- `localOnly: true` keeps identities in this browser and sends no tracking requests. `cacheEvents: false` drops events of unknown visitors.

Pop-up, flyout, full-screen, banner and embedded forms are supported, with teasers, several steps, A/B versions, coupons, countdowns, SMS codes, exit intent and Klaviyo's targeting rules. Place `<div class="klaviyo-form-XyZ789"></div>` for an embedded form. Every place with that class gets one.

Forms can also hold spin-to-win wheels, scratch cards, engagement counters, tracking consent, back-in-stock requests, and buttons that open an inbox, an app link or a web page inside an app. `forms.onUnsupported` receives each type, rule, block or action that this package does not know. Without it, the browser console gets a warning.

A link from Klaviyo's form editor shows a preview of a form, with a bar to close it. A preview sends no form metrics and does not count as a view, also when `kl_forms_off` is set. A submission in a preview is real, as in the original.

Text in forms can hold profile and event data. Klaviyo reveals it only for a token that your server signs:

```ts
client.setTokenProvider(async (visitor) => await fetchToken(visitor));
client.setMarketContext({ country: "GB", currency: "GBP" });
```

### Reviews

`reviews: true` fills the places that Klaviyo Reviews documents: star ratings, the summary, the list of reviews and questions, and the carousel. They use Klaviyo's class names, so that the CSS of a theme keeps working. When the account allows it, the package also adds a rating description of the product for search engines. On Shopify it reuses the identity of a matching description on the page. It adds nothing if Klaviyo's own description is already there.

Customers write a review on a page at Klaviyo. It opens in a new tab. `reviews: { submission: "frame" }` shows it in a dialog instead, and so puts a page from Klaviyo in a frame on your site.

### Product recommendations

`recommendations: true` fills each `<div class="klaviyo-product-recs-slot"></div>`. The optional attributes `data-product-id`, `data-page-type` and `data-recs-entry-id` describe the place. Products can go to the cart of a Shopify store, or of a Salesforce store with the reference architecture. `recommendations: { favorites: true }` adds hearts. Klaviyo switches these on per account together with its Customer Hub.

Shown products and clicks are reported to Klaviyo. As in the original, the `__kla_off` cookie stops the events but not the anonymous counts of shown and clicked products.

### Customer Hub

`customerHub: true` shows the account drawer of Klaviyo's Customer Hub with its launcher. It holds the login by emailed code, orders, returns, tracking, subscriptions, coupons, rewards, favorites, the profile, questions, the cart, the chat with its agent, and Adaptive Search. The settings of the account decide which of them show. `customerHub: { personalization: false }` leaves out the page For You, favorites, rewards, returns and the questions, as Klaviyo does for accounts without them.

- Links to `#k-hub/orders`, `#k-hub/chat` and the other pages open the drawer.
- `customerHubApi` has `open`, `close`, `sendChatMessage`, `sendConversationContext`, `openConcierge`, `openConciergeObjective`, `getActiveConversationId` and `events`. The document gets the event `klaviyo-customer-hub-loaded`. On headless Shopify stores `hydrateProduct` tells the hub which product the page shows.
- Pages can hold `klaviyo-content-block`, `klaviyo-order-tracking-block`, `klaviyo-loyalty-block`, `klaviyo-subscriptions-block`, `klaviyo-favorites-button`, `klaviyo-faq-widget` and `klaviyo-concierge-objectives` elements, and the slots with the classes `klaviyo-wishlist-slot`, `kl-hub-favorites-slot`, `klaviyo-favorites-plp-slot` and `klaviyo-faqs-slot`.
- The drawer lives in the page with Klaviyo's class names, so that the CSS of a theme keeps working. Icons are drawn for this package.
- Shopify, headless Shopify, Salesforce with the reference architecture and WooCommerce stores are supported as far as the original supports them.

Logged-in customers have a session token in local storage until they sign out. Withdrawal of consent removes the hub from the page, closes the chat socket and stops its requests. It also deletes what the hub stored about the visitor: the token, the open conversation and its waiting message, the group in an experiment, the favorites (also those of guests, in the IndexedDB database `kl-atlas`), the record of what they viewed and the coupon codes of Salesforce stores. Marks that hold no identity stay, such as a dismissed welcome message. `reset()` does not sign the customer out of the hub, and `dispose()` deletes nothing.

One request can leave after a withdrawal or `dispose()`. To see which coupons work, the hub tries each in the cart of a Shopify store for a moment. When it has to stop in between, it still puts the visitor's own codes back. This request goes only to the store.

The English texts are our own. Texts in other languages, and texts that the merchant wrote, come from Klaviyo as data. The texts on consent to emails, text messages and recorded chats differ in wording from those of Klaviyo, so read them before you go live. They are in [`english.ts`](https://github.com/inthhq/ownside/blob/main/packages/klaviyo/src/hub/english.ts).

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin the `klaviyo.js` script and its forms modules served in December 2026. The browser tests intercept all traffic and use a placeholder account with synthetic forms, so the shape of forms and replies is inferred from the code that reads them. No live account was tested. The cases compare requests, storage, page events and visible text. In the Customer Hub cases the original shows the English texts of this package, so they do not compare its wording. Layout was compared by eye with screenshots of the original for common forms, the wheel, the scratch card, the consent to tracking, the back in stock button, reviews, recommendations and most pages of the Customer Hub, and at phone width for a few of those pages.

Not implemented:

- In the Customer Hub: the preview of Adaptive Search, which serves Klaviyo's own editor; the Shop Pay button in the cart of the chat, which is a component that Shopify hosts; a chat title, favorites buttons and greetings that the original hard-codes for four named merchants.
- `consent_at_checkout`. Klaviyo's server makes this script for each account, so there is no public code to follow.
- Bot checks by DataDome or a captcha. A server that demands a check refuses the form.
- Login with Shop, and the Wix and Squarespace pixels.
- Buttons that create a support ticket.
- Klaviyo's own error and performance telemetry, and the form data that its landing pages keep in a global.
- Previews of reviews in the Shopify theme editor, and the dialog that helps to install them there.
- `in_app_forms`, which belongs to mobile apps.

A form of a type that this package does not know does not show. As in the original, a rule that is not known does not hold a form back.

Other differences:

- Forms live in a shadow root. Page CSS cannot reach into them, and `document.querySelector` does not find their inputs. The host has the ID `klaviyo-form-<number>`.
- Drop-down fields and the country list use the browser's own `select`, without flags or search.
- Phone numbers are checked for a plausible length only. Klaviyo's server makes the final decision.
- Links in form text open in a new tab. Scripts, event handlers and embedded frames are removed from it.
- Fonts from Google and Adobe still load from those hosts as style sheets when the account uses them.
- When a visitor leaves the last step in kiosk mode, the original loses the names of the next visitor's answers. This package keeps them.
- Inbox buttons also work for lists whose ID starts with a capital letter. The original misses their settings.
- `setJWTProvider` with only a function works. The original ignores it. `setMarketContext` settles its promise. The original waits for the Customer Hub.
- A second look for reviews does not overwrite stars that are already there. `klReviewsObject` exists from the start.
- The frame for writing a review accepts messages from that frame only. The original accepts them from any window.
- A `_kx` token in the address counts only when it consists of the characters that tokens have. The original accepts any text and writes it into other addresses.
- `openAppLink` gets no `javascript:`, `data:`, `vbscript:`, `blob:` or `file:` address. The form still closes.
- Answers over 20 MB count as failed, except those to profile and event requests.
- The original looks for recommendation places until it finds some. This package also fills places that come later.
- Custom CSS for recommendations goes into a constructed style sheet, where `@import` has no effect.
- The lists of crawlers are shorter.
- `reset()` and `clearIdentity` also stop requests and replies for the earlier visitor. In the original they can still arrive and restore the identity.
- In a preview, the original also sends "Form viewed by profile" and stores the version and that the form was closed. This package does not. After a change in the editor it redraws the form from the first step, where the original updates an unchanged structure in place. Page events name the version that shows. The original always names the first one.
- Some error texts and labels are worded for this package. Texts that the account sets stay the same.
- The original listens for a `shopify_client_id`. This package does not.
- Events are not cached while `__kla_off` is set.
- Form metrics are not awaited before the next step, and there is no extra delay for Firefox.
- Consent withdrawal, `flush` and `dispose` are additions.

In the Customer Hub:

- The page for writing a review gets the session, and is obeyed, only when its own frame asks. The original accepts any window of the same origin.
- The store's pages for login, logout, profile and addresses must be `http` or `https` addresses, and attachments `https`. Other ones are ignored.
- The address to return to after a login or a change of the language always belongs to the store, also when the path of the page starts with two slashes.
- A streamed event over one million characters ends the reply.
- Reference cases count repeated reads of the same data, repeated coupon trials and repeated GraphQL questions once. GraphQL questions are compared by operation, context, root field and variables, not by their wording. The same goes for what the browser tells the agent of the chat when a change to the cart fails: only the products and quantities are compared.
- On Salesforce stores the original never offers to apply a coupon, because its check fails on every code before it asks the store. This package does the same. It follows codes that the visitor enters in the cart of the store.
- A link to a page that the store does not support leaves the original without a hub. This package shows the first page.
- When the page for questions has no translations, the original fails to show the questions. This package shows them. English stands in for texts without a translation, where the original prints their key.
- When Adaptive Search ends without a state to refine, the original keeps its controls disabled. This package says that it found nothing and lets the visitor search again.
- The original opens the socket of the chat again when the visitor leaves the chat page. This package keeps the one it has, and reconnects when it closes.
- With a greeting delay of zero, a new message shows in place of the greeting. In the original either can win.
- When the page that has the focus goes away, the focus moves to the drawer. The original leaves it on the document.
- On headless stores the ID of the cart is read each time. The original keeps the first one that it finds.
- The offer and the message beside the launcher are not enlarged by 5%, and they do not depend on the `box-sizing` of the page. The note for order help uses the font of the merchant.
- Like the original, a block in a store page reports a view only when its data was already there.
