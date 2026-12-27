# @ownside/amazon-ads

An experimental, independent implementation of the [Amazon Ads tag](https://advertising.amazon.com/) (`amzn.js`) and its consent helper (`amzn-consent.js`). Bundle the ESM package with your application. The client talks to `amazon-adsystem.com` directly and never runs remote code. It fetches a country header and, for some accounts, event rules in JSON.

## Use the event handler

Import `amazonAds` from `ownside` and add `amazonAds(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent.

`purchase` becomes `Off-AmazonPurchases`. `add_to_cart` becomes `AddToShoppingCart`. `begin_checkout` becomes `Checkout`. `generate_lead` becomes `Lead`. `sign_up` becomes `SignUp`. The handler forwards page views. For custom events, include `shareWith: ["amazon-ads"]` in the declaration.

## Typed client

Create a client in a browser context after the visitor grants permission. It sends no page view until you call `pageView()`.

```ts
import { createAmazonAds } from "@ownside/amazon-ads";

const ads = createAmazonAds({
  region: "NA",
  tagId: "00000000-0000-0000-0000-000000000000",
});
ads.pageView();
ads.event("Off-AmazonPurchases", {
  value: 32.5,
  currencyCode: "GBP",
  clientDedupeId: "order-123",
});
await ads.flush();
```

`identify({ email, phonenumber })` matches later events by contact details. `setMatchId`, `setTcf` and `addTag` configure later events. Pass `{ tagId }` as the third argument of `event` to report to one tag only. `dispose()` cancels open work and removes listeners, timers and frames.

## Existing snippets

Keep the `amzn` stub and remove the script loader.

```ts
import { installAmazonAds } from "@ownside/amazon-ads";

const installation = installAmazonAds();
window.amzn("trackEvent", "AddToShoppingCart", { value: 12 });
```

The installer drains the stub's queue with its original times. Pass `tagId` and `region` if your page does not call `addTag` itself; the installer then also sends a `PageView`, unless `trackPageView` is false. A second call returns the current handle, which has `amzn`, `setConsent`, `flush` and `dispose`.

It supports `addTag`, `addPixel`, `trackEvent`, `trackPixel`, `withTag`, `pixel`, `setRegion`, `setStage`, `setMatchId`, `setUserData`, `addTCFv2` and `disableAATSessionCookie`, and exposes `renewToken`, `updateToken` and `deleteToken`. Set `amazonConsent: true` to expose `amznConsent` as well. Pass a signal instead to send it before the tag starts.

## Data and consent

- `consent` defaults to granted. Pass `consent: false` to send and store nothing until `setConsent(true)`. Events issued while denied are discarded, but tags and settings are kept. The installer's own `PageView` is sent once, after the first grant. Withdrawal stops the tag. `setConsent(false)` deletes its identifiers, also if consent was never granted on this page. `consent: false` at the start means that the visitor has not answered yet and deletes nothing. `dispose()` alone keeps the identifiers, and `setConsent(false)` after it still deletes them. Consent applies to one page: pass a withdrawal to every open tab. If this package stored an Amazon Consent Signal, a refusal replaces it in `amzn_consent` with a denied one, also after `dispose()`. A record that something else on the page stored stays.
- An Amazon Consent Signal is a separate setting. A denied signal still sends events, with the denial attached. It deletes the session ID, the match token and the ad references, and `identify` sends nothing until a new grant. A refusal from a TCF v2 or GPP platform does the same.
- Each event carries its name, attributes, time and a random ID. The browser adds Amazon's own cookies to the request.
- `aatSession` holds a session ID for 30 days. Visitors from Europe, the United Kingdom or an unknown country get one only after a grant from an Amazon Consent Signal, a TCF v2 platform or a GPP platform. Any denial deletes it. Set `sessionCookie: false` to opt out.
- `amznAref` keeps ad references from the `aref` address parameter for 30 days, outside Europe and only while no consent signal applies.
- Contact details are normalized and hashed before they leave the page. Only a value that is a SHA-256 digest as a whole goes out unhashed, in lower case. This also applies to the records of `renewToken` and `updateToken`. Amazon answers with a match token, stored in `aatToken`. A refusal is stored in `AMZN-NoCookieConsent`.
- Events go out with `fetch` and `keepalive`. If that fails, a hidden frame requests the same address once.

## Optional features

| Option | Effect |
| --- | --- |
| `rules` | Follow the event rules in Amazon's account settings. On by default, and used only for tags on Amazon's allowlist. |
| `matchingScope` | Let those rules read an email address and phone number inside this element. |
| `amazonConsent` | Send an Amazon Consent Signal before the tag starts. |

Rules can report clicks and page visits with values from the page, the address or `dataLayer`. Amazon's own tag also reads contact details from anywhere on the page if the account asks for it. This package does so only inside `matchingScope`.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin version 6 of `amzn.js` with the SHA-256 digest `7aadb042…` and `amzn-consent.js` with `0102fb94…` (retrieved in December 2026). The 52 cases intercept all traffic and mask generated IDs and times.

Known differences:

- If the page has a TCF or GPP platform, ad references are not stored before it has answered. The vendor stores them first, also if the visitor refused on an earlier page.
- A denied Amazon Consent Signal, or a refusal from a TCF v2 or GPP platform, also deletes the match token and stops the exchange of contact details. This is deliberate. The vendor deletes only the session ID, and later events still carry the token.
- The vendor takes any text that contains 64 hexadecimal characters for a digest, and sends the records of `renewToken` and `updateToken` unchecked. Both can send a plain address. This package hashes them.
- Account rules never read a password field or a CSRF token of the site. The vendor reads any field that a rule selects.
- If `setUserData` receives no object, the vendor holds every later event until the page closes. This package continues without a match token.
- Console messages differ. The vendor also logs each rule it loads and fires.
- `amzn_consent` errors have different wording. The accepted values and the results are the same.
- Hidden frames are sandboxed and are removed by `dispose()`. The vendor leaves them in the page.
- The allowlist, the rules, deduplication and attribution are controlled by Amazon's servers. Test them with a real account.
