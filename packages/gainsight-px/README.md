# @ownside/gainsight-px

An experimental, independent implementation of the [Gainsight PX web SDK](https://support.gainsight.com/PX), version 0.61.20. It covers events, identities, feature rules, dialogs, sliders, guides, hotspots, surveys, badges, the Knowledge Center, content search, member login, session recording, and pages with frames. Bundle the ESM package with your application. It loads no remote code.

## Use the event handler

Import `gainsightPx` from `ownside` and add `gainsightPx(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. All five standard events keep their names. The handler forwards page views. For custom events, include `shareWith: ["gainsight-px"]` in the declaration.

## Typed client

Create the client after the visitor grants permission, or pass `consent: false` and grant it later. Creating a client adds nothing to `window.aptrinsic`.

```ts
import { createGainsightPx } from "@ownside/gainsight-px";

const px = createGainsightPx({ productKey: "AP-XXXXXXXXXXXX-2" });
px.identify({ id: "user-1", email: "ada@example.com" }, { id: "account-1" });
px.track("Order Completed", { total: 42.5 });
await px.flush();
```

`px.call(...)` runs any command of `window.aptrinsic`, for example `px.call("kcb", "open")`. `px.on(name, listener)` listens to events such as `engagementView` and `surveyResponded`. `flush()` sends waiting batches and resolves after the replies. As in the original, `setUser(...)` is ignored until PX has answered `identify`, so pass what you know to `identify` itself. `dispose()` removes everything that PX drew, listens to or patched, and keeps the visitor for the next visit.

## Existing snippets

Keep the part of the snippet that creates `window.aptrinsic` and your calls. Remove the part that loads `aptrinsic.js`. Call the installer once.

```ts
import { installGainsightPx } from "@ownside/gainsight-px";

const installation = installGainsightPx({ consent: true });
```

It reads the product key from `aptrinsic.p`, the settings from `aptrinsic.c` and the calls from `aptrinsic.q`. You can pass `productKey` and `config` instead. With `consent: false` the queue of the page waits for the first grant. `installGainsightPx` throws when PX itself is already loaded.

## Data and consent

- `consent: false` at the start means that nobody has decided yet: PX sends, stores and deletes nothing. `consent(false)` stops all work and takes down what is shown without reporting it. Data that was already delivered stays with Gainsight.
- `consent(false)` also deletes what PX keeps in the browser, even when consent was never granted on this page. It works after `dispose()` too, while `dispose()` alone deletes nothing. Call it on every page load where you know that the visitor refused. It deletes the cookies on this host and its parent domains, and the entries in local and session storage. That covers the visitor, the session, the login of a member, badges, recent searches and the place in a guide. A copy in a frame leaves this to the page around it.
- Calls that the page makes before the first decision wait for the first grant. Calls made after `consent(false)` are dropped, also when consent is granted later. A saved reference to `window.aptrinsic` does nothing after withdrawal or `dispose()`.
- `aptrinsic("config", "enableTag", false)` is PX's own switch, and this package treats it as a full refusal. It stops requests, recordings and whatever is shown, drops answers that are still on their way, and deletes the same data as `consent(false)`. The style sheet, the listeners of the page and four empty, hidden boxes for the overlay of guides stay, so that `aptrinsic("config", "enableTag", true)` can start again with a new visitor. In a frame, the command only turns that copy off.
- A refusal with that command in the queue counts before PX begins: nothing is sent, not even the request for the settings. If the page calls its own stub while the settings load, the refusal counts when they arrive.
- `enableTag: false` in `aptrinsic.c`, or in the settings of the account, only keeps PX off. It deletes nothing, and PX still requests the settings of the account.
- After a refusal and a new grant with `enableTag` on the same page, one request for engagements can still name the visitor from before the refusal, as in the original. Use `consent(false)` and `consent(true)` to avoid this.
- The visitor is in the cookie `apt.uid` for a year and the session in `apt.sid` for 30 minutes. `sessionCookieTTL`, `localStorageCookie`, `fullDomainCookie` and `sameSiteCookie` change this. Guides, badges and the Knowledge Center keep their progress in web storage under names that start with `apt.` and `px.`.
- Page views are on, as in the original. Set `autoTrackPage: false` to turn them off. They contain the title and the address. Use `filterUrls`, `namedParamFilter`, `excludeUrls` or `maskUrlFunction` to hide parts of it. These do not apply to recordings, which contain the full address, with its parameters, and the title of the page.
- What PX shows comes from your account. Its HTML is cleaned first: scripts, event handlers and frames without HTTPS are removed. The account's own style sheet, `style.css`, is loaded from Gainsight as in the original.

## Optional features

| Option | Purpose |
| --- | --- |
| `autocapture` | Report clicks, choices and forms with the elements around them. Off by default. `{ within: "#shop" }` limits it to a part of the page, and `true` covers the whole page. |
| `recorder` | Record sessions. Pass `record` of `@ownside/replay/record`. The account and `enableSessionRecording` must ask for it too, and it starts only after `identify` changes the user. |
| `config.widgetEnabled` | Show the Knowledge Center of the account. |
| `config.identityTokenProvider` | Return a signed token for protected articles. |
| `config.useTrackEventBatching`, `config.usePOST` | Send events together, or in request bodies. |
| `config.trustedOrigin` | The only origin that copies of PX in frames talk to. Without it, they wait until the page introduces itself. |
| `config.iframeModeEnabled: false` | Let a copy in a frame work alone. |
| `config.framesetMode` | Support pages that consist of `<frame>` elements. |
| `validateEngagementSecurity` | Check engagements against checksums and allowed domains before you publish them. |

`config` takes every setting of `aptrinsic.c`.

### What recordings contain

A recording lasts 30 minutes at most. The privacy mode of the account decides what it hides:

- The default mode hides the values of inputs and the text of `contenteditable` elements. It ignores the selectors of the account, so the text of the page is recorded.
- **`STRICT` records what people type.** It only leaves out the elements that the selectors of the account name.
- `OPEN` records what people type and leaves nothing out.

Passwords are hidden in every mode. `filterUrls`, `namedParamFilter` and `maskUrlFunction` have no effect on recordings: a token in the address, such as `?token=abc`, is uploaded. Leave `recorder` out if that is not acceptable, or exclude those pages in the recording rules of the account.

## Frames and desktop apps

A copy of PX in a frame passes its events to the copy in the top window, which can also show guides, badges and the Knowledge Center at elements inside of the frame. Use this package in both windows for that. The copy in the frame still requests its settings and style sheet itself, and sends `account` and `send feedback` directly. A refusal in the top window does not reach it, so call `consent(false)` in each window. Until the page has introduced itself from an origin of the same site, or of any site with `allowCrossDomain`, a copy in a frame only says that it is there. It keeps up to 100 messages with events and leads until then, and drops them when the visitor refuses. Set `trustedOrigin` to name the page yourself.

Product keys that end in `-4` belong to web views of desktop apps. The app hands over an engagement and its own facts with `call("render", "engagement", { engagement }, facts)`. PX then sends no events, reports engagements to the desktop addresses, and tells the app about sizes and links with `engagementResize` and `engagementLinkClick`.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin release 0.61.20. The fixtures are recordings of the original with all traffic intercepted. The cases cover requests, cookies, events for the page, and the elements, texts, classes and inline styles of engagements, surveys and badges. For the Knowledge Center they cover requests, events, texts and the areas of its panel and button. `test/pages.ts` checks the differences that protect visitors.

The Knowledge Center has markup and styles of our own, also for accounts that use its first version, and its looks were not compared. The drawings of stars, thumbs and sliders in surveys are our own too. Google Fonts are not requested.

### Differences in events and identity

- Autocapture is off unless you ask for it. The original reports every click on the page.
- Reports about errors in the library itself are not sent.
- When `requestTimeoutCritical` cuts off the request for the settings of the account, PX starts with its defaults. The original then never starts.
- The commands `getRegisteredIframesList` and `checklog` do nothing. In the original they only log.
- `namedParamFilter` also covers parameters whose names are percent-encoded, such as `%65mail`. The original compares names as they are written.
- Rules for tracking properties also match addresses that start with `www.`.
- Attribute encryption needs a key that is the base64 text of a JWK. With another key the original looks for an element named `undefined`. This package keeps the selector.
- In frames, commands count only when they come from the top window, and messages only when they come from a frame below. The original accepts both from any window.
- Member login asks for a new token when 80% of its time has passed, and tries once more after a failure.

- Forms leave out tokens of the site such as CSRF tokens, payment cards, one-time codes, and passwords that the page shows. The original only leaves out password fields. The same fields give no value to tracking properties.
- A lead leaves out values that are longer than PX allows for other forms.
- Fields named like members of the DOM, such as `closest`, do not break the reports of a form.
- In a frame, events and leads go only to `trustedOrigin` or to a page that has introduced itself. The original sends them to any page around the frame.
- An answer of more than 5 MB is not read.
- The ID of a guide in the address of the page is always one part of the path of a request.
- `enableTag: false` stops everything at once. The original still uploads the end of a recording, shows and reports an engagement whose request is under way, and keeps `apt.engagementSessionId` in session storage. Here an answer to `identify` or `lead` from before the refusal has no effect either, also when `enableTag: true` follows before it arrives.
- `enableTag: false` in the queue stops PX before it starts. Calls from before it are dropped, except those that add listeners or set the global context.

### Differences in what is shown

- Addresses in engagements, buttons and the Knowledge Center open only over HTTP, HTTPS, `mailto:` and `tel:`. The original also follows `javascript:` addresses.
- Closing PX during the delay of a survey cancels the survey. The original still shows it.
- A question without HTML shows nothing. The original writes "undefined".
- A badge that changed on refresh stays changed. The original can go back to the old one when its rules stop matching.
- Badges in frames appear also when their element arrives late. The original needs `coalesceIframeBadgeScan`.
- After scrolling in a frame, a tooltip stays centered. In the original it moves by half its width.
- A Knowledge Center that belongs to an element in a frame is drawn in the page beside the element. The original draws it inside of the frame.
- Account HTML in the Knowledge Center is shown directly. The original shows it in a frame that Gainsight hosts.
- After feedback in the Knowledge Center, a thank-you page stays. The original reloads the form.
- Searching the Knowledge Center when a custom link matches throws in the original. Here the link is in the list.
- Content search looks for a recent search when you press it. In the original it cannot be pressed. Links to other sites open only over HTTP or HTTPS.
- `validateEngagementSecurity` also answers for guides without a category or a language list. The original never answers.
- On desktop keys the original stops while it starts badges, so `aptrinsic.init` stays false. Here it becomes true. As in the original, links in sliders are not reported there.
- Recordings also mask the first value of text areas and of inputs without a type.
- The button of the Knowledge Center has labels of our own for screen readers. Short default texts, such as those of buttons and empty lists, match the original, because pages and tests look for them.
- `consent`, `flush()` and `dispose()` do not exist in the original.

### Settings without an effect

`badgeUseInterval` and `badgeIframeScanInterval` choose how the original looks for badges, and this package always observes the page. `angularMutationObserver` and `angularAddEventListener` work around zone.js, which this package does not disturb. `enableKcSecureArticle` and `widgetNonce` are for the original's Knowledge Center frame, which does not exist here. `allowBlankSrc` lets the original ask frames without an address who they are, and this package recognizes every frame by its window. `delayClickEvent`, `engagementExcludeUrl`, `keepRuleUrlHash` and `secureCookie` are not used by the original either.

### Not included

These exist only as code or on Gainsight's servers:

- JavaScript that an account writes into engagements or Knowledge Center content. PX has no fixed list of what it can do, so this package removes it. Use `on(name, listener)` for your own code.
- The product mapper, the guide editor, the engagement editor and preview mode. They are remote applications for people who are signed in to Gainsight.
- Autopilot in the Knowledge Center, a remote application with answers from Gainsight's servers.
- The full results page of content search, a widget of Gainsight Customer Communities with answers from its servers. Enter keeps the quick results.
- A chat of another company that the original loads for four customers, and other rules for single customers.
- Decisions of the service, such as audiences, schedules and which engagement a visitor gets.
