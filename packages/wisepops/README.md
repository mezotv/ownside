# @ownside/wisepops

An experimental, independent implementation of the [Wisepops](https://wisepops.com) loader, its popups and its notification feed. Bundle the ESM package with your application. It loads no remote code.

**Classic campaigns need content from your site.** Wisepops generates a script for every classic popup, bar, embed and tab. This package never runs those scripts, so a classic campaign shows nothing until you [supply its content](#classic-campaigns). Second-generation popups and the notification feed arrive as data and work without it.

## Use the event handler

Import `wisepops` from `ownside` and add `wisepops(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. All five standard events keep their names. The handler forwards page views. For custom events, include `shareWith: ["wisepops"]` in the declaration.

The event API receives the name only. Declared fields stay out of this call.

## Typed client

```ts
import { createWisepops } from "@ownside/wisepops";

const wisepops = createWisepops({
  consent: false,
  siteId: "0123456789",
});

wisepops.consent(true);
wisepops.properties({ plan: "pro" });
wisepops.event("cart-opened");
wisepops.goal("goal-hash", 49.9);
wisepops.listen("after-form-submit", (event) => {
  console.log(event);
});
await wisepops.flush();
```

- `siteId` is the `h` parameter in the address of the Wisepops loader. The other settings of the site [come from the loader](#settings-of-the-site).
- `pageview()` looks for campaigns again. Address changes in a single-page application are noticed without it, unless `options.autoPageview` says otherwise.
- `flush()` waits for the settings, sends a page view that is still waiting, and waits for open requests. `dispose()` stops everything and removes elements, listeners and timers.
- The client adds no global.

## Existing snippets

Remove the script tag of the Wisepops loader. Keep the inline part of the snippet if other code calls `wisepops(...)` early, and call the installer once.

```ts
import { installWisepops } from "@ownside/wisepops";

const { consent, dispose } = installWisepops({ siteId: "0123456789" });
```

The installer runs the commands that the page has already queued, and answers later calls to `window.wisepops`, or to the name that the snippet chose. A second call returns the same handle. It throws if the original loader is already running.

| Option | Use |
| --- | --- |
| `siteId` | Required. The `h` parameter of the loader address. |
| `accountId`, `websiteId` | The account number and website ID that Wisepops writes into your loader. |
| `goals` | Goals with their click, address or JavaScript rule. |
| `settings` | Settings of the notification feed, web push and Shopify consent. |
| `pushKey` | The public key for web push. |
| `campaigns` | Classic campaigns by ID, as described below. |
| `onCampaign` | Called when the service chooses a classic campaign that `campaigns` does not have. |
| `onPopupScript` | Receives the JavaScript of a popup variant, which is never run. |
| `options` | The values of the `options` command, such as `browserStorage` and `cookieTTL`. |
| `fonts` | `false` keeps the feed from loading its font from Google Fonts. |
| `nonce` | A nonce for the style element of the bells. |
| `consent` | `false` keeps everything off until `consent(true)`. It deletes nothing. |

### Settings of the site

Wisepops writes the goals, feed settings, web push key and IDs of your account into the loader that it generates. With only a `siteId`, this package downloads `https://wisepops.net/h/<siteId>/loader.js` when it starts, reads these values as text and never runs the file. Allow this address in `connect-src` if your site has a content security policy.

If the loader cannot be downloaded or read, a warning in the console gives the reason. Campaigns still work then, but goals, bells and web push stay off.

To save this request, pass the values yourself. If you give any of `accountId`, `websiteId`, `goals`, `settings` or `pushKey`, nothing is downloaded and the missing ones count as empty.

### Classic campaigns

The scripts of classic campaigns belong to your account, so this package neither loads nor contains them. The service still chooses the campaign, and you supply its content by ID.

```ts
installWisepops({
  campaigns: {
    "41": {
      css: ".card { background: white; padding: 20px }",
      name: "Welcome",
      steps: [
        '<div class="card"><form><input type="email" name="email"><button>Join</button></form></div>',
        '<div class="card">Thanks <button class="wisepops-close">Close</button></div>',
      ],
      tab: "Offers",
      showTab: "after_close",
    },
  },
  onCampaign: ({ id }) => console.warn(`Campaign ${id} has no content`),
  siteId: "0123456789",
});
```

Pass a function instead of an object to draw a campaign yourself. It receives the choice of the service and the same campaign API that the generated scripts use.

## Features

- **Commands:** properties, events, goals, page views, options, listeners, consent and logging, with the methods of the global.
- **Campaigns:** lookup, page, delay, scroll, click, hover and exit triggers, display limits, tabs, experiments and control groups.
- **Popups:** second-generation popups with steps, sanitized markup, a single retry and closing by button, backdrop or Escape.
- **Notification feed:** bells and badges, list and detail views, calls to action, email and one-click forms, push prompts, and product recommendations with variants and a cart.
- **Measurement:** displays, clicks, form submissions, conversions, activity events, Google Analytics and Klaviyo.
- **Shopify:** customer consent, page context, cart and variant changes.
- **Web push:** permission, subscription, key changes and hiding the prompt. Your site hosts the service worker.
- **Debug panel:** the reasons why the service did or did not choose a campaign.

## Data and consent

- `consent` defaults to granted. With `false`, nothing starts, is stored or is sent. The typed client keeps up to 100 calls in memory, and the installer keeps the queue of the snippet.
- `consent(false)` stops everything, also if consent was never granted on this page, and removes all that Wisepops stored in this browser: visitor, visits, session, properties, display history, waiting click conversions, page view ID, feed records, the push prompt pause and the debug switch. Delivered requests cannot be recalled, and an existing push subscription stays in the browser.
- Starting with `consent: false` means that the answer is not known yet. It deletes nothing, so a returning visitor stays known after `consent(true)`. Call `consent(false)` when the visitor refuses.
- `options.defaultConsent: "denied"` keeps its Wisepops meaning: the loader runs and sends requests, but the state lasts only for the browser session until `persist()` or `wisepops("consent", "granted")`. Use `consent: false` when nothing may leave the browser.
- State is kept in the cookies `wisepops`, `wisepops_visitor`, `wisepops_visits`, `wisepops_session` and `wisepops_props`, or in browser storage with `browserStorage`.
- The loader is requested without cookies or visitor data. Other requests go to `wisepops.net` and `activity.wisepops.com`. They contain the page address, referrer, visitor ID, visit times, display history, custom properties and submitted form fields. Images come from the addresses in your campaigns, and the font of the feed comes from Google Fonts unless `fonts` is `false`.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin loader 2.1.136 with its second-stage scripts for popups, the feed, Shopify and the debug panel. The browser tests intercept all traffic, use synthetic answers, and normalize IDs and times.

Known differences:

- The original loses commands that arrive while it works through its queue. This package runs them.
- If the snippet uses another name, the original also leaves an unused `window.wisepops` behind. This package does not.
- Variant JavaScript goes to `onPopupScript` and is never run. Markup from the account is sanitized, so inline event handlers and script addresses are removed.
- Fields of a form that hold a CSRF token or a similar token of the site are not sent. The original sends every named field.
- The link of a recommended product must be a web address. Any other address becomes `#`.
- If the visitor refuses while the browser asks for push permission or subscribes, nothing is sent or stored, and a new subscription is cancelled.
- `@import` in the CSS of an account has no effect, because the styles are constructed sheets.
- Icons and the picture of the empty feed are our own drawings.
- Independent requests that start at the same moment, such as the campaign lookup and a page view event, can leave in another order. Their number and content are the same.
- The original has the settings of the site from the start. This package first downloads them, so it starts slightly later unless you pass them.
- The internal members `__tests__` and `_debugTool` are missing. The first holds the vendor's test helpers, and the second is the loader of the debug script, which is part of this package.

Some surprising behavior is kept on purpose. If the visitor request fails, campaigns wait until a later page view succeeds. Notifications of a control group appear in the feed.

Never compared with the original:

- The look and behavior of classic campaigns. Their scripts are generated for each account and no reference was available. The API that they call was compared with synthetic campaign scripts. The renderer for `campaigns` was only checked in our own browser test.
- The feed on a phone has no recorded case, because the test tools use a fixed desktop window. Its computed styles were compared by hand at 390 pixels, and the browser test covers its behavior.
- Web push with a real service worker and push service. The cases use a synthetic browser API.
- The frames of the attention animation.
- The live loader of an account. The reader was checked with the pinned loader and with synthetic accounts in the same form. If Wisepops changes that form, the warning above appears.
- Live delivery, attribution, reporting and the choice of campaigns, which happen on the servers of Wisepops.
