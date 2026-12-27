# @ownside/gorgias

An experimental, independent implementation of [Gorgias Chat](https://docs.gorgias.com/en-US/advanced-customization-new-chat-81792). Bundle the ESM package with your application. It loads no Gorgias code. Account settings, messages, articles and pictures are fetched as data.

No live account was tested. Try it with your own chat before you rely on it.

## Use the event handler

Import `gorgias` from `ownside` and add `gorgias(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. The handler manages startup, withdrawal and disposal. It skips named events and page views.

## Typed client

Create the client in a browser after the visitor agrees.

```ts
import { createGorgias } from "@ownside/gorgias";

const chat = createGorgias({ appKey: "your-app-key" });
await chat.captureEmail("ada@example.com");
await chat.send("Where is my order?");
chat.on("message:received", (message) => console.log(message));
await chat.open();
```

With `appKey`, the client downloads your published chat bundle as text, reads the settings inside it as data, and never runs it. Pass `config` instead to supply the settings yourself, in the shape of `window.gorgiasChatConfiguration`.

The client also has `captureCart()`, `close()`, `show()`, `hide()` and `off()`. `api` has the whole `GorgiasChat` interface. `ready` resolves once the chat runs, and `flush()` once the current start has finished. `dispose()` closes the connection and removes the chat, its listeners and its timers.

## Existing snippets

Remove the remote script and call the installer. It exposes `window.GorgiasChat`, the older `window.gorgiasChat` and the `gorgias-widget-loaded` event.

```ts
import { installGorgias } from "@ownside/gorgias";

const gorgias = installGorgias({ appKey: "your-app-key" });
const chat = await GorgiasChat.init();
chat.setPosition({ alignment: "bottom-left", offsetX: 10, offsetY: 10 });
chat.updateTexts({ inputPlaceholder: "Write to us" });
gorgias.consent(false);
gorgias.dispose();
```

A second call returns the current installation. Options win over these page globals:

| Global                               | Option                   |
| ------------------------------------ | ------------------------ |
| `gorgiasChatConfiguration`           | `config`                 |
| `GORGIASCHAT_LANGUAGE`               | `language`               |
| `GORGIASCHAT_DISABLE_AUTO_OPEN`      | `autoOpen: false`        |
| `GORGIASCHAT_DISABLE_CONTRAST_COLOR` | `contrastColor: false`   |
| `GORGIASCHAT_DISABLE_GOOGLE_FONTS`   | `accountFont: false`     |
| `HIDE_WIDGET_OUTSIDE_BUSINESS_HOURS` | `hideOutsideHours: true` |
| `GORGIAS_CHAT_CUSTOMER_EMAIL`        | `customerEmail`          |
| `SHOPIFY_PERMANENT_DOMAIN`           | `shopifyDomain`          |

Use `await GorgiasChat.init()` before you call other methods. A method that is called while no chat runs does nothing, except that it still checks its values.

## Data and consent

- Consent defaults to granted. Pass `consent: false` to send, store and delete nothing until `consent(true)`. The typed client keeps calls made before the first start. Calls that wait when consent is withdrawn or the chat is disposed resolve without an effect, and so does `sendMessage()`. Switches set through the API have to be set again after consent returns.
- `consent(false)` closes the connection, removes the chat and deletes what Gorgias stored in this browser, also when consent was never granted. That covers the `gorgias.*` keys and `gorgas.floating-chat-input-next-display-time` (the original's spelling) in both storage areas, and the contents of `ConvertDB`. The next grant starts a new conversation.
- Once an event handler withdraws consent, no other event follows except `destroy`, and `gorgias-widget-loaded` and `cart-updated` stay away too. A `destroy` handler can call `consent(true)` to start a new chat.
- A withdrawal applies to the tab that calls it. A chat in another open tab goes on and stores its data again. Call `consent(false)` in each tab, for example from a `storage` event of your consent tool.
- `dispose()` keeps stored data, so a later client resumes the conversation. `consent(false)` after `dispose()` deletes the data.
- What Gorgias's server holds, such as messages and a captured address, cannot be deleted from the page. Ask Gorgias to delete it.
- The package uses the names and formats of the original, so a conversation, a running AI exchange, seen campaigns and sign-ins survive the change to this package.

| Place | What it holds |
| --- | --- |
| Local storage | Chat token, sign-in tokens for orders and flows, Shopify session token, the address, name and ID of the customer, message times, language, the state of the AI agent, seen campaigns and starters, the comparison group for campaigns (`campaign-ab-group`), short links for 15 days (`tracking-links`), orders and payments (`ssp`), a guest ID, a journey ID and a visit count |
| Session storage | Session ID, active campaigns, the products that the visitor asked about (`product-context`) and dismissed search suggestions (`dismissed-search-assist-queries`) |
| IndexedDB | `ConvertDB`, with the times at which campaigns appeared. Only for accounts with Gorgias Convert |

- Some accounts keep the address and the sign-in tokens on Gorgias's server. The package then sends them over the chat connection and does not write them to the browser.
- With the account flag `chat-respect-shopify-customer-privacy`, the chat follows the customer privacy choices of a Shopify store. Until the visitor allows preference cookies, personal state stays in session storage under `gorgias.privacy-session.`. It moves to local storage once they agree, and back when they withdraw. A refusal also deletes the copies in local storage. Campaigns about the customer and campaign tracking need the matching permissions.
- The chat reads agent availability on each page view and once a minute. It connects to the account's chat host when the visitor opens it, writes, or was active in the last five minutes. Usage events for campaigns, flows, articles, products and orders go to Gorgias.
- On a Shopify storefront, the chat reads the cart and can share it with agents. Use `shareCart: false` to stop that. Product cards read the store's public product data.
- Calls for orders carry the visitor's sign-in token in the address, as in the original. They go to the store's own proxy or to Gorgias, so their request logs can hold it.
- YouTube or Vimeo loads only while a message shows one of their videos. They can set their own cookies.

## Optional features

```ts
const chat = createGorgias({
  appKey: "your-app-key",
  recaptcha: () => grecaptcha.execute("your-site-key"),
  convert: {
    campaigns: myCampaigns,
    revealDiscountOffer: (shopperId, campaignId) =>
      fetchDiscount(shopperId, campaignId),
  },
});
```

- `recaptcha` returns the token that Gorgias asks for before a visitor uploads a file. The installer calls `grecaptcha.execute()` when the page has it. The package does not load reCAPTCHA.
- `convert` supplies campaigns, product recommendations, discount codes and form storage. The installer uses `RevenueAddon` and `GorgiasBridge` when Gorgias Convert's bundle is on the page. Without the bundle, pass `convert.campaigns` to switch campaigns on.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin chat build `48a1a08e8396428bb61fc8cc21e5e91132e4857f`, with a digest for the bundle and each later stage. The 164 browser cases intercept all traffic and use a synthetic account. Every server reply in them is inferred from the code that reads it.

They cover the page API, the published bundle, messages, history, pictures and files, offline mode, address capture, articles, every flow step, orders, returns, sign-in, storefront events, the cart, product cards and options, campaigns with their offers, forms, recommendations, links, limits and holdout groups, conversation starters, the engagement widget, the docked chat, the AI agent with address capture and two open tabs, videos, the waiting line and Shopify customer privacy.

The cases compare requests, socket messages, events, chosen texts and, where a case reads them, stored values. One case sorts the events for answers that become visible together, because the original reports them in a different order from run to run. YouTube and Vimeo are replaced by small scripts that note which video, start time and hash a player gets. The cases do not compare layout. The main views were compared with the original by eye, from screenshots.

### Not included

- Sentry reports and Heap analytics, including `gorgiasChatPendingEvents`. They are services of other companies for Gorgias's own use.
- The reCAPTCHA and accessiBe scripts, because the package loads no remote code. `enableAccessiBe()` only logs a warning.
- Players for YouTube playlists, Wistia, Streamable, `.m3u8` streams and other video services. The original loads a remote script for each. The package shows a link.
- The hidden page that shares storage with Shopify's checkout. It is hosted by Gorgias, and its code is not in the pinned files.
- Preview tools of the Gorgias admin, including the order pages of `setPage()`. They need the admin around the chat.
- Updating a theme's cart drawer after a product is added. That code belongs to the theme.
- The page bundle of Gorgias Convert, which belongs to the account. Its functions can be given through `convert`.
- Vendor artwork, file icons, courier logos and fonts. The page has to provide the account's font.

### Known differences

**Interface**

- CSS given to `setConversationStartersStyles()` applies to our own class names.
- The launcher is named "Open chat widget" or "Close chat widget" with the unread count. The original always names it after its text.
- An opening chat puts the focus in the input. The original focuses the window around it.
- "See previous message" always shows. The original shows it only under the pointer.
- When the page reloads while the AI agent waits for a required address, the start page keeps its input. The original shows none there.
- The link of a product that a message is about is named "Show details" with the name of the product. The original uses the name alone.
- Files that are still uploading have no color of their own.
- An order card is not itself a button. The name of the order is.
- With no orders, the orders page says so. The original leaves it empty. After a sign-out there, "Track orders" lets the visitor sign in again, where the original does nothing.
- Line breaks in the order text of a flow are kept. The original collapses them.

**Data**

- `event:sent` names the `bundleUrl` only when the package loaded the published bundle with `appKey`. With `config` there is no such address to report. The cases leave the value out.
- Product options, prices and variants come from the store's `/products/<handle>.js`. The original asks the Storefront API. Both were recorded to add the same variant.
- The cart is read once per page. The original reads it for each header it draws.
- The order pages of a flow show the choice that the service sent. The original first asks for a sign-in when its flow token has expired.
- A campaign card shows recommended products also without the account flag for click tracking. The original does not.
- Short links are kept apart by campaign. The original can reuse the link of another campaign, and asks for the links of a recommendation twice.
- The original adds a number to `excludeIds` when a campaign ID starts with digits. The package does not.
- After a flow hands over without an address, the package keeps the address it knew. The original forgets it until the page reloads.
- Files are sent to `https:` addresses only, and a product opens only at a web address. Replies over 10 MB count as failed.
- `?gmkid=` in the page address gives the guest ID only if it has up to 64 letters, digits, `_` and `-`. The original takes any text.
- A video player is heard only from its own origin.
- A picture is requested once. The original requests it again on each drawing.

**Interface for page code**

- When the settings cannot be loaded, the console shows a warning. `init()` stays pending, as in the original.
- Methods that are called before the chat is ready do nothing. The original throws.
- `revealDiscountOffer` receives the account ID as text through the typed client. The installer passes a number to `GorgiasBridge`, as the original does.
- Consent, `flush` and `dispose` are additions.

As in the original, `enableOfflineMode()`, `disableOfflineMode()`, `hidePoweredBy()` and `setPrivacyPolicyPositioning()` have no effect, and store events and visit counting wait for Convert's bundle or its `gorgias-convert-bundle-loaded` event.

### Never compared

- Real accounts, real server replies and theme code
- Older snippets that load the chat with an `applicationId`. The package asks for the bundle with an `appKey`, and whether Gorgias accepts the older ID there is unknown.
- The update of the waiting line each minute. The cases compare its text when the chat opens.
