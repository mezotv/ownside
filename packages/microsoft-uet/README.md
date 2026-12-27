# @ownside/microsoft-uet

An experimental, independent implementation of the [Microsoft Advertising UET tag](https://help.ads.microsoft.com/apex/index/3/en/56682). Bundle the ESM package with your application. The client requests images and beacons from `bat.bing.com` and `bat.bing.net` directly and loads no remote code or settings.

## Use the event handler

Import `microsoftUet` from `ownside` and add `microsoftUet(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. All five standard events keep their names. The handler forwards page views. For custom events, include `shareWith: ["microsoft-uet"]` in the declaration.

After marketing consent, the handler sends Microsoft the initial page address and each single-page route it tracks. **Query strings are included by default.** If your query strings can contain private values, set `removeQueryFromUrls: true` before upgrading or enabling the handler. This keeps the path for route counts. It cannot recall addresses sent earlier.

In an iframe, the handler reports one page load. UET uses the embedding page’s address when available and falls back to the frame’s address otherwise. The handler skips virtual page views for routes inside the frame. UET omits the HTTP `Referer` header on image requests and consent pings, even if the page allows full referrers.

**Before starting UET, remove `bat_debug` from the address and clear any existing `_uetdbg` session cookie.** If you use Microsoft’s debugger, use a dedicated test ID. UET reads a 13-digit number or lowercase UUID from `bat_debug` at startup, even with `removeQueryFromUrls: true`. It can write the cookie before it processes UET ad-storage consent. Denying ad storage leaves the cookie in place and still allows the startup ID to reach Microsoft as `dbg` on the initial page, later routes and conversions.

Removing the parameter after startup leaves the ID in memory. Stop the client, remove the parameter, clear the cookie and restart. Without the parameter, UET can reuse the cookie value as `dbg` when ad storage is allowed. Withdrawing Ownside marketing consent stops the integration and clears its cookies.

**URL fragments can still reach Microsoft.** Even with query removal enabled, forwarded conversion events can include the fragment (the part after `#`) in the `p` field. Keep private values out of fragments or remove them from the address before starting UET or sending events.

```ts
import { microsoftUet } from "ownside";

const uetVendor = microsoftUet({ id: "99000001", removeQueryFromUrls: true });
```

## Typed client

Create a client in a browser context after the visitor grants permission. It sends no page load until you call `pageView()`.

```ts
import { createMicrosoftUet } from "@ownside/microsoft-uet";

const uet = createMicrosoftUet({ id: "99000001" });
uet.pageView();
uet.event("purchase", {
  transaction_id: "order-123",
  revenue_value: 32.5,
  currency: "GBP",
});
await uet.flush();
```

`pageView()` reports the page load once. Pass a path, such as `uet.pageView("/cart")`, to report a virtual page. `set` stores values that later events of a matching type inherit. `dispose()` drops queued events and removes listeners, timers, history wrappers and beacon elements.

## Existing snippets

Keep the `uetq` stub and remove the script loader. Pass the options from the snippet's `new UET(o)` call.

```ts
import { installMicrosoftUet } from "@ownside/microsoft-uet";

const installation = installMicrosoftUet({
  ti: "99000001",
  enableAutoSpaTracking: true,
});
window.uetq.push("event", "sign_up", { method: "email" });
```

The installer sends the page load, then drains the stub. Pass `pageLoad: false` to push it yourself. It also exposes `UET`, `UET_init` and `UET_push`. A second call returns the current handle, which has `uetq`, `setConsent`, `flush` and `dispose`. `uetq` stays the same object while consent changes, so saved references keep working and follow consent. `uetq.push` accepts the `event`, `set`, `consent`, `config` and `pageLoad` commands, and the older `{ ec, ea, el, ev }` objects.

Set `errorBeaconLevel` to 1 to report rejected events to Microsoft. A rejected event is never thrown. It dispatches a `uetError` event on `window` instead.

## Data and consent

- `consent` defaults to granted. Pass `consent: false` to send and store nothing until `setConsent(true)`. Commands issued while denied are discarded. `setConsent(false)` stops the tag and deletes its cookies and their local storage backups, including those of earlier visits, also if consent was never granted on this page. `consent: false` at the start means that the visitor has not answered yet and deletes nothing.
- Tags that the page creates with `new UET(o)` or `UET_init` follow the consent of the installation. While denied they drop commands. A page load that they were asked for is sent once consent is granted.
- UET consent mode is a separate setting. `uet.consentMode("default", "denied")` or `uetq.push("consent", "default", { ad_storage: "denied" })` still sends events, but to `bat.bing.net` and without any identifier from cookies or local storage. Values that the page supplies are still sent: `vid`, `pid` and whatever its address contains, such as an ad click ID. A `wait_for_update` holds the first events for up to 10 seconds.
- Each page event includes the page address, referrer, title, language, screen size, load time and a hash of the plugin names. Set `removeQueryFromUrls` to drop query strings. This option leaves URL fragments intact and still allows a valid `bat_debug` value through as `dbg`.
- The tag stores a session ID (`_uetsid`, one day), a visitor ID (`_uetvid`, 390 days) and ad click IDs (`_uetmsclkid` and `_uetclxid`, 90 days). Set `storeConvTrackCookies: false` to store none of them.
- A cookie named `_uetmsdns` with the value 1 stops all sending. Use `msDnsCookie` to choose another name.
- Consent, page hide and page show events use `fetch` with `keepalive` and `referrerPolicy: "no-referrer"`. Browsers without keepalive support use an image with the same referrer policy. Requests are not retried.

## Optional features

| Option | Effect |
| --- | --- |
| `enableAutoSpaTracking` | Report history changes as virtual pages. |
| `disableAutoPageView` | Wait for an explicit `page_view` event. |
| `pagePid`, `gtagPid` | Send contact details with the page load. |
| `signals` | Apply the account and region flags from your tag. |
| `clarity` | Share the UET page ID and consent state with a Clarity client. |

`setUser({ em, ph })` and the `pid` field match conversions by email address or phone number. Plain values are normalized and hashed before sending. SHA-256 digests are sent as supplied.

`uetq.push("config", "tcf", { enabled: true })` reads ad storage consent from an IAB TCF v2 consent platform. Where a consent signal is required, the tag also detects Google consent mode and a TCF platform. Set `enableAutoConsent: false` to turn that off.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin `bat.js` with the SHA-256 digest `667f83c5…` (retrieved in December 2026). The 64 cases intercept all traffic and mask generated IDs, load times and random cache keys.

Known differences:

- **Virtual pages**: with `removeQueryFromUrls`, the original still sends the query of `page_path`, of `page_location` and of addresses that automatic navigation tracking finds. This package removes it there as well.
- The vendor's debug flag `bat_dbgff=disablesb` in the page address lifts the account's denial of ad storage. This package ignores it.
- If a consent platform that the tag detected by itself listed Microsoft and later stops doing so, this package denies ad storage. The vendor can keep it allowed when the page has set a consent default without `ad_storage`.
- A contact value counts as a digest only if it has 64 hexadecimal characters. The vendor takes any 64 letters or digits and sends them unhashed.
- While ad storage is denied, no request contains an identifier that was read from storage. The vendor keeps sending the user ID (`uid`, from `uidCookie` or `_uetuid`) if an earlier event read it, and always sends the debug ID (`dbg`) of the `_uetdbg` cookie. A debug ID in the page address is sent in both.
- As in the original, a Google consent update that is marked `gtm_update` is only reported, not applied, unless the account flags `ec` or `ea` are set in `signals`. Send `ad_storage` without that source to deny storage.
- Microsoft serves a small script per tag. It exists only as JavaScript, not as data, so this package never requests it. Copy its account and region flags into `signals`, and pass a Clarity client as `clarity` if the script loads Clarity. Without `signals`, only the vendor's time zone rule marks a visitor as needing a consent signal.
- The visual event setup editor is not included. Microsoft Ads opens it in a page that an administrator is configuring, and it consists of two more remote interface scripts. It does not affect the events of visitors. The other debug features work: the acknowledgement, the `bat_debug` parameter and the exchange of the Clarity project ID.
- For an invalid event the vendor dispatches `uetError` and then throws. This package only dispatches the event, with the same message, because an exception would stop your own code after the `push` call. No request differs.
- `clarityProjectId` has no effect. The vendor loads Clarity from its own domain for it. Pass a Clarity client as `clarity` instead.
- The vendor blocks cookies for five fixed tag IDs in browsers set to German. That account rule is not included. Set `storeConvTrackCookies: false` if it applies to you.
- The internal methods of the vendor's `uetq` object are not reproduced. Only its own script calls them. The public members are `push`, `uetLoaded`, `snippetEventQueue`, `beaconParams`, `insightsGetCookie`, `insightsSetCookie`, `setExternalMid` and `setUserSignals`.
- Conversion goals, remarketing lists and deduplication run on Microsoft's servers. Test them with a real account.
