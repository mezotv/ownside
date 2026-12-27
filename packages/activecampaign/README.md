# @ownside/activecampaign

An experimental, independent implementation of [ActiveCampaign site tracking](https://help.activecampaign.com/hc/en-us/articles/221542267-An-overview-of-Site-Tracking), its Conversations chat and its web personalization. Bundle the ESM package with your application. It loads no ActiveCampaign code. Chat settings, messages and content changes are fetched as data.

## Use the event handler

Import `activeCampaign` from `ownside` and add `activeCampaign(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. The handler forwards page views and skips named events.

## Typed client

Create the client in a browser after the visitor agrees. It reports the current page. Report later pages of a single-page application with `pageView()`.

```ts
import { createActiveCampaignTracking } from "@ownside/activecampaign";

const tracking = createActiveCampaignTracking({
  accountId: "123456",
  services: ["tracking"],
});
tracking.identify("ada@example.com");
tracking.pageView();
await tracking.flush();
```

The services are `tracking`, `conversations` (chat) and `wp` (web personalization). Without `services`, the client runs those that the account allows. If the account's reply does not say, it runs all three, as the original does. `visitorId()` returns the ID that ActiveCampaign assigned. `dispose()` removes the chat, closes its connection and stops all requests.

## Existing snippets

Keep the queue function from the tracking code and remove the remote script loader. The installer drains the queue and replaces the function that `visitorGlobalObjectAlias` names, usually `vgo`.

```ts
import { installActiveCampaignTracking } from "@ownside/activecampaign";

const tracking = installActiveCampaignTracking();
window.vgo("setEmail", "ada@example.com");
window.vgo("update");
tracking.consent(false);
tracking.dispose();
```

It supports `setAccount`, `setEmail`, `setTrackByDefault`, `setSiteAllowParameter`, `addService`, `settings`, `process` and `update`. As in the original, `process` reports nothing until `setTrackByDefault` is true or the command is `vgo("process", "allowTracking")`. The installer also exposes `visitorGlobalObject`. A second call returns the current installation.

## Data and consent

- Consent defaults to granted. Pass `consent: false` to send and store nothing until `consent(true)`. Withdrawal removes the chat, cancels requests and puts personalized content back. `consent(false)` also deletes the visitor cookie and saved chat tokens of earlier visits, even if consent was never granted on this page. `consent: false` at the start means that the visitor has not answered yet and deletes nothing. An email address that came from ActiveCampaign or the chat is forgotten too, while one that your site set stays. Granting reports the page again.
- Each visit sends the page address with its query, the referrer, the email address you set and the visitor ID to `prism.app-us1.com`. The `tracking` service sends the address, email and visitor ID to `trackcmp.net`.
- `prism_<account>` keeps the visitor ID for 30 days. Links in ActiveCampaign emails carry a `vgo_ee` parameter that identifies the recipient. The client reports it, removes it from the address bar and keeps it in `temp_ee` for five seconds.
- The chat stores a connection token in local storage under `conv_ws_<visitor>`. Session storage remembers dismissed welcome messages. An email address entered in a chat form is also used for tracking.

## Optional features

```ts
const tracking = createActiveCampaignTracking({
  accountId: "123456",
  conversations: { delay: 5, labels: { send: "Ask us" } },
  onSiteMessages: (script, { url }) => console.log(url, script.length),
});
```

- `conversations.delay` waits a number of seconds before showing the chat. The chat uses the visitor's language, and `labels` replaces its texts. `webFont: true` loads the original's font from Google. It is off by default.
- `onSiteMessages` receives the script that ActiveCampaign returns for site messages. The package never runs it.
- `endpoints` sets addresses on your own domain. See [First-party endpoints](#first-party-endpoints).
- `siteAllowsParameter: false` is for sites that answer the `vgo_ee` parameter with a missing page.

## First-party endpoints

ActiveCampaign's hosts answered without CORS headers when we checked them in December 2026, so the browser hides their replies. The visit is still reported, but a first-time visitor gets no ID and therefore no page view at `trackcmp.net`, chat or personalization. To read the replies, forward two paths of your own domain and pass them as `endpoints`:

```ts
const tracking = createActiveCampaignTracking({
  accountId: "123456",
  endpoints: {
    tracking: "/visits/page", // https://trackcmp.net/t_prism_sitemessages.php
    visitor: "/visits/id", // https://prism.app-us1.com
  },
});
```

Forward the query, the `User-Agent` and the visitor's IP address in `X-Forwarded-For`. Do not forward your site's cookies.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin the `diffuser.js`, `widget.js` and `wp-controller.js` scripts served in December 2026. The browser tests intercept all traffic and use synthetic accounts, so every account reply in them is inferred from the code that reads it. No live account was tested.

Known differences:

- Web personalization encodes the page address and email in its request. The original does not, so a page address can add parameters or cut off the email. New image addresses must pass the same check as links.
- Replies from `prism.app-us1.com` and `trackcmp.net` are scripts in the original. This package reads the visitor ID, email and services from the first and never runs either. If the browser hides a reply because of CORS, only a visitor ID from an earlier reply is available. Use [first-party endpoints](#first-party-endpoints).
- The email token `vgo_ee` is removed from reported addresses wherever it appears, also when its name is percent-encoded. The original removes the first one and compares the name as it is written.
- Site messages do not appear unless your `onSiteMessages` hook shows them.
- The visual editor for web personalization is not included. Scripts, event handlers, embedded frames and unsafe addresses are removed from personalized HTML. The text of a `script` element of the page is never changed.
- The chat is an independent interface with the original's main IDs and class names. Its markup and appearance differ in detail. The texts are our own translations into the original's 21 languages. As in the original, a language that the site saved with i18next (`i18next` cookie or `i18nextLng` in local storage) comes before the browser's first language, and English replaces languages that are missing. The original's `?lng=` parameter has no effect, because its chat runs in a frame that does not see the address of the page. This package does not read it either. The original also saves the chosen language, and this package does not.
- Date questions use the browser's own date field instead of the original calendar.
- The chat connects with WebSocket and falls back to HTTP long polling when no socket opens. The original starts with HTTP and upgrades to WebSocket. The fallback uses neither HTTP streaming, which delivers the same messages, nor JSONP, which runs remote scripts. The original's connectivity check is left out. After an interruption, this package fetches missed messages again instead of resuming the connection.
- Command errors are `Error` objects with the original text. The original throws plain strings.
- `update` after `setSiteAllowParameter` works. From its code, the original appears to throw at the end of that command.
- `conversationsGlobalObject` and `wpGlobalObject` are not exposed.
- Consent withdrawal, `flush` and `dispose` are additions.
