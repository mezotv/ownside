# @ownside/liveintent

An experimental, independent implementation of the [LiveIntent tag](https://www.liveintent.com/) (LiveConnect hub v3.21.0). Bundle the ESM package with your application. It loads no remote code. Events go to `rp.liadm.com`, identity requests to `idx.liadm.com`, and the optional partner sync page comes from `i.liadm.com`.

## Use the event handler

Import `liveintent` from `ownside` and add `liveintent(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. All five standard events keep their names. For custom events, include `shareWith: ["liveintent"]` in the declaration.

## Typed client

Create the client after the visitor grants permission.

```ts
import { createLiveIntent } from "@ownside/liveintent";

const client = createLiveIntent({
  appId: "a-00xx",
  identityResolutionConfig: { publisherId: 30117 },
});
client.collect({ event: "conversion", amount: 12.5, currency: "GBP" });
const { uid2 } = await client.resolve({ resolve: ["uid2"] });
await client.flush();
```

If no event is sent within 120 milliseconds, the client sends one for the page. Change the delay with `defaultEventDelay`. `flush()` waits for commands that are already queued, not for timers. `resolveNonId()` returns an empty string unless `plainNonId` is on. `dispose()` cancels requests and removes listeners, timers and the frame.

## Existing snippets

Keep the settings in `window.LI`, remove the script loader and call the installer once.

```ts
import { installLiveIntent } from "@ownside/liveintent";

const liQ = installLiveIntent({
  config: { appId: "a-00xx", sync: true },
});
liQ.push({ event: "viewProduct", items: ["sku-42"] });
liQ.resolve(
  (identity) => console.log(identity),
  (error) => console.warn(error),
  { resolve: "uid2" }
);
```

`config` replaces `window.LI`. The published script contains its account's settings, so copy them here. The installer drains the arrays in `window.liQ` and `window.liQHub`, then replaces them. It also accepts a `{ config }` item in the queue. If `window.liQHub` already runs, the installer uses it. If `window.liQ` already runs, the installer throws an error.

`window.liQHub` accepts the commands `register_client`, `collect`, `resolve`, `nonid`, `log` and `debug` for application, distributor and custom accounts. All of them run one at a time.

## Data and consent

- Consent defaults to granted. With `consent: false` nothing is sent or stored. `resolve` fails with `BlockedByConsentError` and events are dropped. A withdrawal or `dispose()` during a lookup fails it with the same error. Withdrawal cancels work and removes the frame. `consent(false)` deletes LiveIntent's cookies and storage entries, also if consent was never granted on this page. This includes the cookies and storage entries that `resolve` commands on this page name in `write_to_cookie` and `write_to_local_storage`. Identities that were resolved on an earlier visit are deleted only if the page issues the same `resolve` command again, because the package does not know their names otherwise. `consent: false` at the start means that the visitor has not answered yet and deletes nothing. `dispose()` keeps them, because another LiveIntent installation on the page may use them. A package that includes this client has to pass a denial on with `consent(false)`. A new grant registers the same clients again.
- The hub also reads TCF, GPP and US Privacy signals and follows changes. A visitor under GDPR needs all 11 purposes, both special features and vendor 148. A GPP string for section 2 without that TCF consent stops everything that the client does by itself: automatic events, stored identifiers, email extraction, partner sync, ID5 and failure reports. Events that the site sends still leave. Consent strings in the settings replace these signals and never permit a visitor under GDPR.
- Each event sends the page address, referrer, canonical address, visitor ID and event data. Use `urlCollectionMode: "no_path"` and `queryParametersFilter` to reduce the address.
- Addresses in event data are masked. The first valid `email`, `emailHash`, `hash` or `hashedEmail` field is sent as MD5, SHA-1 and SHA-256 digests, and stays in use for later events and identity requests.
- The visitor ID is kept for two years in a cookie and in local storage. Decision IDs from `li_did` are kept for 30 days in `lidids.*` cookies. `_li_ss` holds the state of partner sync.
- `identifiersToResolve` names cookies or storage entries of other vendors. Their values are sent with every event and identity request.
- One failure in ten is reported to `rp.liadm.com` with the error message and the page address without its query.

## Optional features

**Partner sync.** `sync: true` opens LiveIntent's page in a hidden, sandboxed frame. That page contacts other advertising companies. Set `euns` as your account requires.

**Email extraction.** This is off by default. It runs only for the selectors, query parameter patterns and page globals that you list, about one second after the page starts.

```ts
createLiveIntent({
  appId: "a-00xx",
  emailExtraction: {
    emailCssSelectors: ["#newsletter input[type=email]"],
    queryParameterRegexes: ["^email$"],
    windowPropertyPaths: ["account.email"],
  },
});
```

These requests go to `rpr.liadm.com` and contain MD5, SHA-1 and SHA-256 digests of the addresses. Password fields are never read. Get permission for this specific use. `eventTriggeredCollection` repeats the extraction on page events, and `pageDependentSettings` adds rules for chosen hosts and paths.

**ID5.** `id5Collection: { enabled: true }` waits for an ID5 library that your page loads. This package never loads it.

**Your own domain.** `liveConnectSetup: { type: "first_party", baseUrl: "https://example.com/li" }` sends events and identity requests through your proxy. The proxy adds the visitor ID, and partner pixels in replies are not requested.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin the script of the sample account `a-00xx`. They cover its settings and synthetic accounts for the other features. The browser tests intercept all traffic and normalize times and generated IDs.

Known differences:

- Extraction by CSS selector skips CSRF tokens of the site: fields such as `_csrf`, `csrf-token` meta tags, `nonce` attributes, and digests that follow a token name in a link, attribute or inline script. The original takes any hexadecimal text of the right length for a hashed address and sends it.
- Email extraction sends digests and masks addresses in the page address. The original sends both as readable text. Whether LiveIntent accepts digests in these requests was not tested.
- An address inside a longer value, such as the page address or referrer, is replaced with its MD5 digest. The original does this only if the value is nothing but an address.
- An address whose name looks like a digest is still hashed. The original cuts it off and sends the name as a digest.
- Consent answers are accepted only from the frame that was asked, and partner pixels only with an `http` or `https` address.
- After a withdrawal the original keeps its message listener. This package removes it, so a late reply of the sync page is not saved.
- A refusal by TCF or GPP signal applies at once. The original first finishes the command that is running, with its retries. After a refusal by TCF this package also sends no failure reports and does not start ID5, and it deletes the identities that `resolve` commands stored.
- While GPP asks for privacy without a TCF consent, the original still sends extracted email addresses, opens the partner sync page, starts ID5 and reports failures. This package does not.
- The sync frame is sandboxed and uses `display: none`. The original leaves it transparent and unrestricted.
- `debug` lists commands, failures and `log` entries, but not the original's other notes or their context.
- An invalid command is reported without the list of its problems. Page globals from another frame that only look like a `Set` are refused.
- The original ignores `pixelTimeout` and `identityResolutionConfig.ajaxTimeout` in `window.LI`. This package does too. Use `pixelSyncSettings.pixelTimeout` and `resolveSettings.timeout` of `register_client`.
- Internet Explorer's `XDomainRequest` and `attachEvent` are not supported.
- What LiveIntent does with the data, including matching, partner selection and attribution, happens on its servers and was not tested.
