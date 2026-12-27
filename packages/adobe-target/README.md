# @ownside/adobe-target

An experimental, independent implementation of the [Adobe Experience Platform Web SDK](https://experienceleague.adobe.com/en/docs/experience-platform/collection/js/js-overview), which serves Adobe Target, and of [at.js 2](https://experienceleague.adobe.com/en/docs/target-dev/developer/client-side/at-js-implementation/overview), the older Target library. Bundle the ESM package with your application. It talks to the Edge Network at `edge.adobedc.net`, or to your Target server with at.js. It shows offers and messages, and reports what visitors do with them. It loads no remote code.

## Use the event handler

Import `adobeTarget` from `ownside` and add `adobeTarget(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. All five standard events keep their names. The handler forwards page views. For custom events, include `shareWith: ["adobe-target"]` in the declaration.

## Typed client

```ts
import { createAdobeTarget } from "@ownside/adobe-target";

const target = createAdobeTarget({
  datastreamId: "00000000-0000-4000-8000-000000000000",
  orgId: "INTHFAKE@AdobeOrg",
  consent: false,
  prehidingStyle: "#hero { opacity: 0 !important }",
});

target.consent(true);
await target.sendEvent({ renderDecisions: true });
await target.sendEvent({
  type: "commerce.purchases",
  xdm: { commerce: { purchases: { value: 1 } } },
});
await target.flush();
```

Every option of the Web SDK's `configure` command works, apart from the differences listed below. Each command is a method with typed options and results: `appendIdentityToUrl`, `applyPropositions`, `applyResponse`, `createEventMergeId`, `createMediaSession`, `evaluateRulesets`, `getIdentity`, `getLibraryInfo`, `getMediaAnalyticsTracker`, `sendEvent`, `sendMediaEvent`, `sendPushSubscription`, `setConsent`, `setDebug` and `subscribeRulesetItems`.

`flush()` waits for running requests. `dispose()` stops requests and removes listeners, observers, timers and messages. Offers already applied to the page stay.

## Existing snippets

Keep the inline `alloy` snippet and remove the `alloy.min.js` script tag. Call the installer once. It answers the queued commands of every instance in `window.__alloyNS`. Without a snippet it creates `window.alloy`.

```ts
import { installAdobeTarget } from "@ownside/adobe-target";

const { command, dispose } = installAdobeTarget({
  config: {
    datastreamId: "00000000-0000-4000-8000-000000000000",
    orgId: "INTHFAKE@AdobeOrg",
  },
});
await command("sendEvent", { renderDecisions: true });
dispose();
```

Leave `config` out if the page runs `alloy("configure", …)` itself.

| Option | Use |
| --- | --- |
| `consent` | `false` keeps every instance off until `consent(true)`. It deletes nothing. |
| `onOfferScript` | Receives scripts in offers and messages, as described below. |
| `identityPartners` | Returns ID5 and RampID identities for Adobe Advertising. |

### Scripts in offers

Offers can hold scripts that somebody wrote in Adobe's interface. This package never runs them. `onOfferScript` receives the `code` or `src` of each script and the `container` it belongs to, so your application can decide what to do.

Offers also cannot change the content or attributes of a `<base>` or `<script>` that the page already has, with the Web SDK or at.js. A new base address would move every later relative script, and text in an empty script would run.

```ts
installAdobeTarget({
  onOfferScript({ code, container }) {
    if (code?.includes("startCarousel")) {
      startCarousel(container);
    }
  },
});
```

## at.js

Remove the at.js script tag and pass the settings that your copy of at.js was built with. Pages keep using `adobe.target`, `targetGlobalSettings`, `targetPageParams` and `targetPageParamsAll`.

```ts
import { installAtjs } from "@ownside/adobe-target";

const { consent, dispose, flush } = installAtjs({
  clientCode: "inthfake",
  imsOrgId: "INTHFAKE@AdobeOrg",
  consent: false,
});
consent(true);
```

`clientCode` is required, unless `targetGlobalSettings` on the page has it. `serverDomain` defaults to `<clientCode>.tt.omtrdc.net`. Every other setting has the name and default that Adobe documents. `createAtjs` takes the same options and returns the functions without globals:

```ts
import { createAtjs } from "@ownside/adobe-target";

const target = createAtjs({ clientCode: "inthfake", pageLoadEnabled: false });
const response = await target.getOffers({
  request: { execute: { mboxes: [{ index: 0, name: "hero" }] } },
});
if (response) {
  await target.applyOffers({ response, selector: "#hero" });
}
```

`getOffer`, `applyOffer`, `getOffers`, `applyOffers`, `triggerView`, `trackEvent`, `sendNotifications` and the `at-…` events work as in at.js 2.10.2. So do the page load request, views, flicker control, click tracking, Analytics and Audience Manager data, the ID service, Adobe opt-in (`optinEnabled`), quality assurance links and traces.

### Adobe Tags

`createTargetExtension` runs the Adobe Target v2 extension of a Tags property in `@ownside/adobe-analytics`:

```ts
import { installAdobeAnalytics } from "@ownside/adobe-analytics";
import { createTargetExtension } from "@ownside/adobe-target";

installAdobeAnalytics({
  container,
  extensions: { "adobe-target-v2": createTargetExtension() },
});
```

It takes its settings from the property. The first Analytics request waits for Target, and a redirect offer cancels it.

## Features

- **Offers:** all visual changes, HTML offers, redirects, views, prehiding, flicker control, decision scopes and surfaces, display and click reports, quality assurance mode and at.js cookie migration.
- **Messages and content cards:** in-app messages in a frame, rules that run in the browser, event history and card subscriptions.
- **Identity:** first-party and third-party visitor IDs, `CORE` IDs, links that carry the visitor to another domain and migration from the older Visitor script.
- **Collection:** page context, link clicks with grouping, streaming media, the older media tracker, web push subscriptions, Audience Manager destinations and Adobe Advertising.
- **Debugging:** `alloy_debug=true`, `window.__alloyMonitors` and Adobe's Assurance sessions.

## Data and consent

- `consent` defaults to granted. While it is denied, nothing is stored or sent, and commands of the page stay in the queue until the next grant, also after a withdrawal. The methods of the typed client and the returned `command` resolve with `{}` instead.
- `consent(false)` cancels requests and stops all instances. It deletes the cookies that identify the visitor (`kndctr_…_identity`, `kndctr_…_cluster`, `kndctr_…_advertising`, `AMCV_…`, `mbox` and `mboxEdgeCluster`), event history and clicked links, also when an earlier visit left them or consent was never granted on this page. The option `consent: false` at the start means that the answer is not known yet, so it deletes nothing. `kndctr_…_consent` stays, because it holds the visitor's own choice. A script cannot delete cookies that a server marked as HTTP-only. Cookies for Audience Manager destinations stay too, because Adobe's answers choose their names. A later grant applies the last configuration again. Delivered events cannot be recalled.
- With `pushNotifications`, the visitor ID is also in the IndexedDB database `alloyPushNotifications`, where Adobe's service worker reads it. `consent(false)` deletes that record, so the service worker has no settings until the next grant and cannot report what happens to a message. The browser's push subscription stays. End it with `PushSubscription.unsubscribe()` if messages must stop.
- Content that `prehidingStyle` hides shows again when consent ends or after `dispose()`.
- Media trackers and `subscribeRulesetItems` subscriptions end with consent. A saved tracker and a saved `collectEvent` function then resolve with `{}` or nothing and send no data. Create them again after a new grant.
- Consent belongs to one page. Other open tabs continue and can store identifiers again, so call `consent(false)` in each of them.
- Adobe's own `defaultConsent` option and `setConsent` command work too. They tell the service about the choice, and that request itself is sent. Use `consent: false` when nothing may leave the browser.
- The service sets the `kndctr_…` cookies through its answers. Session storage keeps clicked links and the debug switch. Local storage keeps event history for message rules if `personalizationStorageEnabled` is on.
- With at.js, every call waits while consent is denied and runs at the next grant. Withdrawal deletes `mbox`, `mboxEdgeCluster`, `at_check`, `at_qa_mode`, `at_preview_mode` and the `tgt:` measurements in local storage. Offers already shown stay.
- When consent ends during a request, `getOffers` rejects and `getOffer` calls `error`. After `dispose()`, `getOffers` and `applyOffers` reject, also for calls that were waiting, and the functions with callbacks do nothing.
- A new grant repeats the page load request of at.js, but not the changes that it has already made on this page. The visitor gets a new ID, so Target can choose other offers, which then appear on top of the earlier ones. Reload the page if that matters. Listeners from `trackEvent({ selector, type })` return with the grant.
- `telemetryEnabled` defaults to `true`, as in at.js, and sends the speed of earlier requests with the next one.
- `clickCollectionEnabled` defaults to `true`, as in the original. It reports download, exit and internal links. Set it to `false`, or use `clickCollection.filterClickDetails` to choose.
- `thirdPartyCookiesEnabled` defaults to `true`, as in the original, and sends the first request to `adobedc.demdex.net` in browsers that allow it.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin Web SDK 2.30.0 and at.js 2.10.2, as the Tags extension ships it. The browser tests intercept all traffic, use synthetic answers, and normalize IDs and times.

Known differences:

- Scripts in offers and messages go to `onOfferScript`. Event handler attributes and script URLs are removed from offer HTML.
- The scripts of ID5 and LiveRamp are not loaded. Their identities come from `window.ID5` or `window.ats`, if the page has them, or from `identityPartners`.
- The Adobe Advertising ID needs a hidden frame from `pixel.everesttech.net`, which runs Adobe's own code in its own origin. It opens only if an advertiser is enabled. `advertising.dspEnabled` controls the ID5 and RampID requests, not this frame. This client stops waiting after 10 seconds. The original waits forever.
- Advertising cookies wait for consent, and a waiting or failed ad conversion does not hold `configure` back.
- Several problems in one set of options can be listed in another order, and so can the commands in the error for an unknown command. `sendMediaEvent` for an unknown player names the missing session, where the original fails with a `TypeError`.
- Failed background work is logged. The original leaves an unhandled rejection.
- As in the original, message rules that run in the browser see no page URL, title or referrer, unless the event includes them.
- Web push needs Adobe's service worker, which is a separate file and not part of this package. `sendPushSubscription` works with a service worker that your application registers.

- Partner images load from `http` and `https` addresses only. Redirects and message links also open `mailto` and `tel` addresses, but nothing else.
- The data center in a cookie is used only if it looks like one, because any script can write the cookie. Answers longer than 10 MB are not used.
- A message with the Adobe Advertising ID counts only if it comes from the frame that this package opened. The original accepts one from any window with that host name.
- Link names leave out text that a visitor is writing, passwords and tokens such as CSRF tokens. Clicks are also reported in forms whose fields hide members of the form, such as `<input name="id">`, where the original fails.

Known differences in at.js:

- Scripts in offers go to `onOfferScript`. Redirect offers open only `http` and `https` addresses.
- `overrideMboxEdgeServer` uses only a number from the cookie. The original puts any text of the cookie into the host name.
- Adobe's visual editor script (`target-vec.js`) is not loaded, so activities cannot be edited on a page that uses this package.
- Decisions always come from the server. The build of at.js in Tags has no on-device decisioning, so there was no reference for `decisioningMethod`.
- `mboxCreate`, `mboxDefine`, `mboxUpdate` and `registerExtension` only print a warning, as in at.js 2.
- Wrong types cause no exception where at.js fails with a `TypeError`, such as a number for the position of a moved element.
- The Tags action "Add Params to All Requests" is not in the reference libraries. It follows Adobe's documentation and was not compared.
