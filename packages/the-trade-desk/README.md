# @ownside/the-trade-desk

An experimental, independent implementation of The Trade Desk's [Universal Pixel](https://open.thetradedesk.com/provider/docsApp/GuidesProvider/data/doc/TrackingTagsUniversalPixel) with its UID2 and EUID client. Bundle the ESM package with your application. No script runs in your page except this package. Cookie matching opens The Trade Desk's own page in a hidden, sandboxed frame.

## Use the event handler

Import `theTradeDesk` from `ownside` and add `theTradeDesk(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent.

`add_to_cart` becomes `addtocart`. `begin_checkout` becomes `begincheckout`. `generate_lead` becomes `lead`. `sign_up` becomes `signup`. The handler forwards page views. For custom events, include `shareWith: ["the-trade-desk"]` in the declaration.

## Typed client

Create the client after the visitor grants permission.

```ts
import { createTheTradeDesk } from "@ownside/the-trade-desk";

const pixel = createTheTradeDesk({
  advertiserId: "your-advertiser-id",
  pixelIds: ["your-pixel-id"],
});
pixel.track({ event_name: "purchase", currency: "GBP", value: 32.5 });
await pixel.flush();
```

`track` sends an event to the account or pixels that it names, and otherwise to the one from the last `init`. Events wait up to two seconds for cookie matching. An event that names an unknown account waits five seconds for its `init` and is then sent as it is. `optout` reports an opt-out. `init` adds an account or updates one. `dispose()` stops all work and removes the frames and listeners.

## Existing snippets

Keep the `ttdConversionEvents` queue stub and remove the script loader.

```ts
import { installTheTradeDesk } from "@ownside/the-trade-desk";

const installed = installTheTradeDesk();
installed.ttdConversionEvents("event", { event_name: "addtocart" });
```

The installer runs the `ttdConversionEventsLayer` queue and handles later entries: `init`, `event` and `optout`. It also provides `ttdConversionEvents.dumpConfigs()` and `.dumpDynamicParams()`, `TTDConversionEvents`, and the older `TTDUniversalPixelApi`, `ttd_up_api` and `ttd_dom_ready`. A second call returns the current handle.

## Data and consent

- `consent` defaults to granted. Pass `consent: false` to send and store nothing until `consent(true)`. Accounts added while consent is denied start after the grant. Events do not. Withdrawal removes the frames and drops waiting events. `consent(false)` deletes the saved UID2 and EUID identities, also if consent was never granted on this page. `consent: false` at the start means that the visitor has not answered yet and deletes nothing. Consent applies to one page: pass a withdrawal to every open tab. A UID client that the page itself runs keeps its state.
- Every `init` opens `https://insight.adsrvr.org/track/cei` in a hidden frame with the account, pixels and page address. There, The Trade Desk sets its own cookies and can match them with partners. `enableCookieSyncing: false` asks it not to match partners. The frame still opens.
- The frame has the `sandbox` attribute. It cannot reach your page, navigate it or open windows. Your content security policy must allow it in `frame-src`.
- Events go to `https://insight.adsrvr.org/track/realtimeconversion` with your parameters and the page address. If the browser blocks the request, a frame at `/track/rt` carries the event's simple values.
- IAB signals are read from `__tcfapi` or `__gpp` and added to each request. They do not stop requests. Use `consent` for that.
- `dataProcessingOption` sets limited data use, such as `{ policies: ["LDU"], region: "US-CO" }`.
- Without `uidConfig`, this package stores nothing on your site.

## UID2 and EUID

```ts
const pixel = createTheTradeDesk({
  advertiserId: "your-advertiser-id",
  pixelIds: ["your-pixel-id"],
  uidConfig: {
    email: "person@example.com",
    serverPublicKey: "UID2-X-P-…",
    subscriptionId: "your-subscription-id",
  },
});
```

The email address or phone number is hashed, encrypted for the UID operator and exchanged for a token, which later events carry. Requests go to `https://global.prod.uidapi.com` or `https://prod.euid.eu`. The token is refreshed while the page is open. Only one pixel per page can use UID.

- Pass `email`, `emailHash`, `phone` or `phoneHash`. Hashes are base64 SHA-256.
- To find an address on the page instead, set `cssSelectors`, `detectionEventType` (`"click"` or `"submit"`) and `detectionSubject: ["email"]`. Only elements that match your selectors are read, including those in shadow roots and same-origin frames, and never password fields. `detectDynamicNodes` also covers elements added later.
- You can report an address yourself with a `detected-identifier` event on `window`.
- The identity is stored in local storage (`UID2-sdk-identity`, `EUID-sdk-identity`, and the same names with `_config`), or in the `__uid_2` and `__euid` cookies if the page chose cookies. An opt-out is remembered for three days.
- With `installTheTradeDesk`, `window.__uid2` or `window.__euid` offers the UID SDK's methods. If the page already has one of these clients, it is used and left in place.

## Optional features

- `ga4MeasurementId` adds the visitor and session IDs from the Google Analytics cookies.
- `dynamicParams` fills event parameters from the page. Each value is a variable path, a function such as `shop.total()`, or the name of a form field. Values in the event win. Settings from your Trade Desk account arrive through the frame and work the same way.

```ts
installTheTradeDesk({
  dynamicParams: {
    "your-pixel-id": [
      { evaluatedParameter: "value", parameterValue: "shop.total()" },
    ],
  },
});
```

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin version 3.0.0 of `https://js.adsrvr.org/up_loader.3.0.0.js`, retrieved in December 2026, with the SHA-256 digest `c8489b13…`, and version 4.0.1 of the UID2 and EUID SDKs that it loads. All traffic is intercepted, and a synthetic operator answers the UID requests.

Known differences:

- Dynamic parameters never read password fields or CSRF tokens of the site. The original sends any field that a setting names.
- Settings are accepted only from The Trade Desk's frame over HTTPS, and the UID address in them must also use HTTPS. The original checks neither.
- An email address is normalized before it is hashed, as the UID specification requires. The original hashes the text as it is, so `Person@Example.com` gives a different and unusable token there.
- A token is no longer sent after the visitor opts out or the token expires. The original keeps sending the last one until the page closes.
- `detectionEventType: "onsubmit"` listens for `submit`. The original waits for an event named `onsubmit`, which browsers never send.
- An address that detection finds is not announced to the page with a `detected-identifier` event. Detection continues if the UID service rejects an address.
- An `optout` without a matching account stays an opt-out. The original sends it as an ordinary event.
- Your event objects are not changed. The original writes its additions into them.
- A consent answer that arrives after an `init` also applies to the next `init`.
- A legacy event that waits for a UID token is sent once when the page is hidden. The original can send it each time.
- Unknown commands are ignored. The original throws.
- Console messages are not printed, including the `enable-ttd-pixel-available-param-analysis` report. The dump functions return their values.
- `setupGoogleSecureSignals` of the UID SDK is not included. The pixel never calls it, and it only starts a separate script that your page must load from the UID project.
- Cookie matching, attribution and token creation run on The Trade Desk's servers. Test them with a real account.
