# @ownside/eloqua

An experimental, independent implementation of the [Oracle Eloqua asynchronous tracking scripts](https://docs.oracle.com/en/cloud/saas/marketing/eloqua-user/Help/EloquaAsynchronousTrackingScripts/EloquaAsynchronousTrackingScripts.htm). Bundle the ESM package with your application. The client sends requests to `https://s<site-id>.t.eloqua.com/visitor/v200/svrGP`, or to your own tracking hostname. It loads no remote code.

## Use the event handler

Import `eloqua` from `ownside` and add `eloqua(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. The handler forwards page views and skips named events.

## Typed client

Create the client after the visitor grants permission. Call `pageView()` for each page.

```ts
import { createEloquaTracking } from "@ownside/eloqua";

const eloqua = createEloquaTracking({
  siteId: "1973398186",
  firstPartyCookieDomain: "tracking.example.com",
});
eloqua.pageView();
eloqua.pageView({ url: "/virtual/pricing", optIn: "country" });
eloqua.trackEvent("/files/guide.pdf");
```

`optIn` tells Eloqua whose permission to require. It accepts `disabled`, `country` or `all`. Add `banner: true` with `onOptInBanner` to show your own banner on a first visit.

Use `optIn()`, `optOut()`, `globalOptIn()`, `globalOptOut()` and `optStatus()` for Eloqua's own opt-in record. `lookup(key, criteria)` resolves to the fields of a web data lookup, and `customerGuid()` resolves to the visitor GUID.

## Existing snippets

Keep the `_elqQ` array and remove the remote script loader. The installer runs the queued commands, replaces `_elqQ` with a live queue and adds `window._elq`.

```ts
import { installEloquaTracking } from "@ownside/eloqua";

const eloqua = installEloquaTracking();
eloqua.push(["elqSetSiteId", "1973398186"], ["elqTrackPageView"]);
eloqua.push([
  "elqDataLookup",
  "lookup-key",
  "<V_Email>a@example.com</V_Email>",
]);
```

All `elqCfg.min.js` commands work, including function entries. Existing callbacks also work: the installer calls `SetElqContent` and `elqCreateOptInBanner`, and defines `GetElqContentPersonalizationValue`, `GetElqCustomerGUID` and `elqGetOptOutStatus` when a reply arrives.

## Data and consent

- Consent defaults to granted. Pass `consent: false` to either factory to send nothing and write no cookie. Settings such as the site ID still apply. Tracking calls made while denied are dropped.
- Withdrawal cancels pending replies. `consent(false)` deletes the `ELQSITEVISITED` and `ELOQUA` cookies that a script can reach, also if consent was never granted on this page. It also removes the `GetElqCustomerGUID` and `GetElqContentPersonalizationValue` functions that the installer defined. `consent: false` at the start means that the visitor has not answered yet and deletes nothing. `dispose()` alone keeps the identifiers, and `consent(false)` after it still deletes them. Consent applies to one page: pass a withdrawal to every open tab. It keeps `OPTIN`, which records the visitor's choice. It sends no request. To record an opt-out in Eloqua as well, wait for `optOut()` before calling `consent(false)`.
- Page views contain the address, referrer and timezone offset. With a first-party cookie domain they also contain the GUID from the `ELOQUA` cookie, and an `OPTIN` value of `0` blocks them.
- Requests include credentials, so Eloqua's server can read and set its own cookies.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin the `elqCfg.min.js` file with SHA-256 `f823dfa6…`. The browser tests intercept all traffic and normalize only the millisecond counter.

Known differences:

- Eloqua answers lookups, status requests, GUID requests and opt-in banner checks with a script. This package requests the same URL as data, never runs the reply and reads the values from its text. The browser hides that text unless the tracking host sends CORS headers for your origin with credentials allowed. Eloqua still receives the request, but the promise resolves to `undefined` and callbacks do not run. Proxy the endpoint through your own origin if you need the replies.
- The reply parser was tested with synthetic replies that define the documented callbacks. It was not tested with a real account. Pass `parseLookup` if your lookup replies have another shape.
- Tracked links longer than 2,036 characters use an image request. Eloqua uses a hidden iframe.
- `dispose` follows a link that `trackOutboundLink` holds back at once.
- `dispose` leaves callbacks defined by earlier replies in place.
- Consent, `flush` and `dispose` are additions.
