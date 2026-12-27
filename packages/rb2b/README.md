# @ownside/rb2b

An experimental, independent implementation of the [RB2B](https://www.rb2b.com/) visitor identification script. Bundle the ESM package with your application. It loads no remote code. Visits go to RB2B's API gateway on `execute-api.us-west-2.amazonaws.com`.

## Use the event handler

Import `rb2b` from `ownside` and add `rb2b(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. The handler manages startup, withdrawal and disposal. It skips named events and page views.

## Typed client

RB2B connects visitors with people and companies. Create the client after the visitor grants permission.

```ts
import { createLiveIntent } from "@ownside/liveintent";
import { createRb2b } from "@ownside/rb2b";

const client = createRb2b({
  accountKey: "YOUR_ACCOUNT_KEY",
  geography: { ipApiKey: "KEY_FROM_YOUR_SCRIPT" },
  identity: {
    alocdn: true,
    liveIntent: (options) =>
      createLiveIntent({ ...options, appId: "YOUR_LIVEINTENT_APP_ID" }),
    usBrowserSpeed: true,
  },
});
client.assignIdentity("customer-42");
```

Replace `YOUR_LIVEINTENT_APP_ID` with your LiveIntent app ID. Omit `liveIntent` to skip that lookup.

The client waits three seconds, finds the visitor's location, asks the chosen partners, and sends one visit. The visit leaves no sooner than six seconds after that wait. `collect()` sends that visit as soon as the location is known. `flush()` waits for running requests, not for timers. `dispose()` removes the timers.

RB2B writes your account's settings into its script. Copy them from there: `autoTrigger`, `companyCollection`, `disableEvents`, `disableRepeats`, `domains`, `excludeOnUrl`, `externalCookie`, `geoFence`, `triggerOnUrl` and `apiGateway`.

## Existing snippets

Remove the script loader and call the installer once. It provides `window.reb2b` and reads `window.rb2bConfig.options`.

```ts
import { installRb2b } from "@ownside/rb2b";

const { reb2b } = installRb2b({
  accountKey: "YOUR_ACCOUNT_KEY",
  geography: { ipApiKey: "KEY_FROM_YOUR_SCRIPT" },
});
reb2b.assignIdentity("customer-42");
```

## Data and consent

- Consent defaults to granted. With `consent: false` nothing is sent or stored, and calls are dropped. A withdrawal cancels work. `setConsent(false)` deletes RB2B's cookies and storage entries, also if consent was never granted on this page. `consent: false` at the start means that the visitor has not answered yet and deletes nothing. `setConsent(false)` also passes the denial to the LiveIntent client that it created on this page, which deletes LiveIntent's identifiers. If no client was created on this page, or you install LiveIntent yourself, deny consent in that package too. `dispose()` keeps all identifiers, and `setConsent(false)` still deletes them afterwards. Consent applies to one page: pass a withdrawal to every open tab.
- Global Privacy Control stops the client. So do automated browsers and pages in frames.
- If the page uses CookieYes, the client waits until the visitor accepts advertising cookies. It stores nothing before that. An ID from `assignIdentity()` is kept in memory until then.
- **`geography` sends the visitor's IP address to ip-api.com** and keeps the answer in a cookie for 20 days. Pass a function to use your own source. Without a location, `geoFence` lets nothing through. Set it to false to send visitors from every country.
- **Each `identity` partner is off by default.** It receives a request with its own cookies and can answer with the MD5 digest of the visitor's email address. These lookups run only for visitors in the United States.
- On a page that `excludeOnUrl` or `triggerOnUrl` leaves out, neither the location nor a partner is asked, unless you call `collect()`. The pinned script has no such rules, so this was not compared with it.
- A visit contains the page address and title, the referrer, digests, location, the Facebook cookies `_fbp` and `_fbc`, HubSpot's visitor ID, your ID, and RB2B's visitor and session IDs.
- The visitor ID stays for 360 days in a cookie and in local storage. A digest from an `ec_b2b` link in an RB2B email is kept for the same time.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin the script that RB2B publishes for its own site, retrieved on 24 December 2026. RB2B does not number its releases. The browser tests intercept all traffic, replace the account key and the ip-api.com key, shorten delays, and normalize session IDs. Settings that RB2B's own site does not use (path rules, repeat limit, external cookie and an open fence) have unit tests only.

Known differences:

- While CookieYes refuses advertising or has no answer, nothing is stored. The original stores its visitor and session IDs, the referrer and the email digest first, and then waits.
- Only a hexadecimal digest is accepted from an `ec_b2b` link or a partner's answer. The original accepts any 32 characters from a link, which can be a readable email address.
- The original loads LiveIntent's `lc2.js`. This package takes the client of `@ownside/liveintent` instead, and the tests use a stand-in on both sides.
- The original contains RB2B's ip-api.com key. This package leaves that key out, so you must supply it.
- A call to `collect()` before the location is known waits. The original loses the visit.
- The original always answers a page address with `verifyge=true` and can redirect to the referrer's origin. Here you turn this on with `verification`, and the redirect only goes to `app.rb2b.com`.
- The original refuses to run from addresses other than RB2B's own. That check does not apply to bundled code. `scriptUrl` is still sent with each visit.
- `window.reb2b` exists at once, not after three seconds.
- Identification itself happens on RB2B's servers and was not tested.
