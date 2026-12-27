# @ownside/attentive

An experimental, independent implementation of the [Attentive tag](https://docs.attentive.com/). It reports shop events, subscribes phone numbers at checkout, and chooses and places sign-up creatives. Bundle the ESM package with your application. It runs none of Attentive's scripts in your page.

## Use the event handler

Import `attentive` from `ownside` and add `attentive(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent.

`add_to_cart` becomes `addtocart`. `begin_checkout` becomes `checkout`. `purchase` keeps its name. Other standard events are skipped. The handler forwards page views. Custom events are skipped.

## Typed client

Create the client in a browser after the visitor agrees. The site slug is the part before `/dtag.js` in your tag address, `https://cdn.attn.tv/<slug>/dtag.js`.

```ts
import { createAttentive } from "@ownside/attentive";

const client = createAttentive({
  siteSlug: "example",
  settings: { ceid: "AbC" },
});
client.track("productview", { name: "Shoe", price: 20, sku: "42" });
client.track("purchase", {
  cart_total: 27.5,
  currency: "USD",
  orderId: "1009",
  products: [{ name: "Shoe", price: 20, quantity: 1, sku: "42" }],
});
client.join("+15555550100");
await client.flush();
```

Creating a client reports a page view. `settings` is the JSON object that your `dtag.js` assigns to `__attentive_cfg`. `join()` subscribes a number to marketing messages, `transactionalJoin()` to messages about the order. Both need `ceid`. `visitorId()` returns the ID that Attentive uses for this browser. `dispose()` stops all work and removes the creative.

## Existing snippets

Remove the `dtag.js` script and call the installer once.

```ts
import { installAttentive } from "@ownside/attentive";

const installation = installAttentive({
  siteSlug: "example",
  settings: { ceid: "AbC", mef: "ACTIVE" },
});
window.__attentive.fireEvent("addtocart", { name: "Shoe", price: 20 });
installation.consent(false);
installation.dispose();
```

- **No sign-up form appears by default.** `dtag.js` shows the account's creative. This installer does so only if you set [`creatives`](#creatives).
- `__attentive` offers `show()`, `hide()`, `trigger(filter, anonymousId, email, creativeId, hidden)` and `fireEvent(name, data)`.
- As in the original, `fireEvent()` needs `mef: "ACTIVE"`, waits half a second and drops other calls meanwhile. It also drops a call without data. `mef: "ACTIVE"` turns off automatic product events. The typed `track()` has none of these limits.
- Settings that are already in `window.__attentive_cfg` are used too. The object is frozen.

A second call returns the current installation.

## Product events

Unless `products` is `false`, the client looks twice a second for products that were viewed, added or bought. It reads the addresses of images that Meta Pixel, Google Analytics and Shopify requested, Shopify's page data, Open Graph and schema.org markup, and `ShopifyAnalytics`. `settings.bca` also watches the page's own cart buttons.

Attentive's script holds tables with the selectors and choices of its merchants. They are not copied. Set what your site needs:

```ts
createAttentive({
  siteSlug: "example",
  products: {
    fields: { price: [{ selector: "#price" }], sku: [{ path: "item.id" }] },
    sources: { cart: ["shopify"], purchase: ["facebook"] },
    rename: (event) => (event === "ordercomplete" ? "purchase" : undefined),
    transform: (event) => ({ ...event, currency: "GBP" }),
    personalData: "#checkout",
  },
});
```

`personalData` is off by default. It lets the client read phone numbers and email addresses within that element, from fields the visitor fills in and from the page's order data. They are kept in cookies and sent with a purchase. The original does this on every page.

## Creatives

A creative is a pop-up or button that asks for a phone number or an email address. Attentive draws it with a page on its own servers. Creatives are off by default, and then none is requested.

- `creatives: { frame: true }` loads Attentive's page in a cross-origin frame. Its code runs in Attentive's origin, not in yours. The client places the frame, locks scrolling, watches for exit intent and answers its messages.
- `creatives: { render }` loads nothing. Your function receives the creative as data, draws it and returns a function that removes it. Call `controls.report()` for each step, for example `{ action: "LEAD", phone }`, so that cookies, callbacks and analytics follow. Reporting does not subscribe anybody.

Attentive keeps display rules and callbacks per account as code. The client never downloads that code. Pass the ones you use, by their original names:

```ts
createAttentive({
  siteSlug: "example",
  creatives: { frame: true },
  rules: {
    DISALLOWED_COOKIES: { key: "member" },
    CUSTOM_LEAD_EVENTS: ({ phone }) => console.log(Boolean(phone)),
  },
});
```

## Data and consent

- Consent defaults to granted. Pass `consent: false` to send and store nothing until `consent(true)`. Withdrawal removes the creative, cancels requests and stops all watching. `consent(false)` deletes the visitor ID and Attentive's other cookies and storage entries, including those of earlier visits, also if consent was never granted on this page. A visitor who agrees again counts as new. `consent: false` at the start means that the visitor has not answered yet and deletes nothing. Product events that happened without consent are never reported. Consent applies to one page: pass a withdrawal to every open tab.
- `__attentive_id` identifies the browser for six years, or 13 months with `settings.gdpr`. `settings.cxd` shares it between subdomains. Once a day the client asks Attentive whether several people share the ID and replaces it if so.
- Every event carries the visitor ID and the referrer. Product events and requests for a creative also carry the full page address.
- `attntv_mstore_` cookies keep the coupon, and with `personalData` the phone number, email address and products, for ten minutes or until the browser closes. Other `__attentive_` cookies keep page views, campaign parameters, the referrer and closed creatives.
- Links in Attentive messages identify the recipient. The client reports these IDs to Attentive.
- Settings such as `klv`, `ges`, `nbes` and `sdes` hand a submitted email address or phone number to other tools on the page. Creatives can report steps to Google Analytics, Meta Pixel and Northbeam.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin `analytics.js` 3.07.10, the creative tag 05050867 and the `dtag.js` that loads both, as served in December 2026. The browser tests intercept all traffic and use synthetic accounts. No live account was tested.

Not covered:

- **Attentive's creative page.** It could not be obtained: the public test account returned no creative and the host refused direct requests. How it draws a creative and submits a sign-up is unknown, so this package cannot replace it. The cases put a synthetic page in the frame and compare the messages in both directions, the page layout and the requests. Whether the real page accepts this client is untested.
- Code that Attentive writes for one account: the merchant tables, the client configuration and a custom `analytics.js` (`os: "CUSTOM"`). Use `products` and `rules` instead.

Differences:

- `trigger()` and `show()` do nothing unless `creatives` is set.
- When a creative is hidden without being closed, the original leaves the rest of the page hidden from screen readers. This client restores it. It also restores the page's own inline styles after a scroll lock, where the original removes them.
- Messages are accepted only from the window of the creative, and only while it shows the site of the creative or an Attentive site over HTTPS. The original accepts any origin. Cookies, vendor IDs and other messages go only to the site of the creative's address, and to the Attentive site that last sent a valid message. The original sends them to whatever page the frame shows. If a creative's address redirects to another host, that page is not greeted.
- A creative needs an `http` or `https` address. The original opens any address in the reply.
- `SET_COOKIE` can only write names that start with `__attentive`.
- Two scripts report a link ID in the original. The browser may merge these identical requests, so either one or two arrive.
- Every Google Analytics product uses its own ID for the Shopify lookup. The original reuses the ID of the product before.
- `attnOverlayLoaded` and `attnOverlayHidden` are not set on `window`. The timing data for a creative has no load times of scripts that do not exist here.
- `POST events.attentivemobile.com/fbook/meta/override`, which reports a Meta Pixel search, is not sent. The original sends it only for merchants in its own table.
- The image `id.attentivemobile.com/sh/i` passes on the ID in `window.__attni`. The email address in it is sent as readable text only if you set `personalData`. The original always sends it.
- Attentive's warnings about the number and size of cookies are not sent.
- A creative waits up to a quarter of a second for the daily check of the visitor ID.
- Consent, `flush`, `dispose` and the typed `track`, `join` and `visitorId` methods are additions.
