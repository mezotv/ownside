# @ownside/matomo

An experimental, independent implementation of [Matomo's JavaScript tracker](https://developer.matomo.org/guides/tracking-javascript-guide) and of the five plugins in Matomo Cloud's script. Bundle the ESM package with your application. The client posts to your own Matomo server or to Matomo Cloud and never downloads or runs remote code.

## Use the event handler

Import `matomo` from `ownside` and add `matomo(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **measurement** consent. All five standard events keep their names. The handler forwards page views. Declared custom events are included.

Events use the category `Ownside`, the event name as the action and the numeric value when present.

## Typed client

```ts
import { createMatomo } from "@ownside/matomo";

const matomo = createMatomo({
  matomoUrl: "https://matomo.example.com",
  siteId: 7,
  consent: false,
  enableLinkTracking: true,
});
matomo.consent(true);
matomo.tracker.trackEvent("Checkout", "Add to cart", "sku-42", 32.5);
matomo.flush();
```

`matomo.tracker` has the methods that [Matomo documents](https://developer.matomo.org/api-reference/tracking-javascript). Use `cloudId: "example.matomo.cloud"` for Matomo Cloud, or `trackerUrl` for any other address. The first page view is sent when consent allows it. Pass `trackPageView: false` to send your own.

`flush()` sends requests that wait for a batch. `dispose()` drops them and removes every listener, timer, observer and element. The client adds nothing to the page's globals.

## Existing snippets

Keep the `_paq` calls and remove the remote script loader. `installMatomo()` runs the queue with Matomo's order of settings, and exposes `Matomo`, `Piwik`, `AnalyticsTracker`, `piwik_log` and a live `_paq`. A second call returns the same handle.

```ts
import { installMatomo, matomoPlugins } from "@ownside/matomo";

const handle = installMatomo({ plugins: matomoPlugins });
handle.dispose();
```

On a page without a snippet, pass the options of the typed client. `matomoAsyncInit`, `matomoPluginAsyncInit` and the hooks of each plugin work as documented. After `dispose()` the page keeps a plain `_paq` array, so later calls do no harm and wait for the next installation.

## Data and consent

- Consent defaults to granted, unless the visitor opted out earlier. With `consent: false` the client sends nothing and sets no visitor cookies until `consent(true)`. This applies to every tracker, also to those from `Matomo.getTracker()` and `piwik_log`, and before the page's queue runs. A `setConsentGiven` in that queue has no effect then, and neither has `setCookieConsentGiven` or `rememberCookieConsentGiven` before `consent(true)`, also after a refusal. Events from before that moment are held and sent when consent arrives, as in Matomo. A new page view drops older ones.
- `consent: false` at the start means that the visitor has not agreed yet. Nothing is deleted, and it wins over consent that an earlier page remembered in `mtm_consent`.
- `consent(false)` stops all requests, except the limited data of `requireConsentForRestrictedData`. It drops those that wait, deletes the visitor cookies and the A/B variations, also those of earlier pages, and remembers the refusal in `mtm_consent_removed`. `dispose()` keeps the cookies, and trackers that the page kept do nothing after it.
- A refusal also deletes visitor cookies that earlier pages of the same site ID stored with another cookie domain or path. The browser hides cookies of a path outside the current address, so those stay until the visitor refuses there. Cookies with another `setCookieNamePrefix` stay too.
- Consent applies to one tab. Call `consent(false)` in every open tab of the site, because a tab that does not hear of the withdrawal keeps sending and can store the visitor again.
- A message from Matomo's opt-out frame may refuse tracking from any address of the tracker's host. It may allow tracking again only from the tracker's exact origin, or from the same host over https. The original compares only the host.
- `requireConsent`, `requireCookieConsent`, `requireConsentForRestrictedData`, `optUserOut`, `setDoNotTrack` and `disableCookies` work as in Matomo. `requireConsentForRestrictedData` **keeps sending limited data** without consent. Use `requireConsent` or `consent: false` if a refusal must stop everything.
- Cookies start with `_pk_` (visitor, session, referrer, custom variables, recording choices) or `mtm_` (consent). A/B tests keep the visitor's variation in local storage under `MatomoAbTesting`, or in cookies when storage is blocked.
- Requests carry the page address, title, referrer, screen size, page timing, plug-ins and browser client hints. `disableBrowserFeatureDetection` turns the device details off.

The first request is followed by a pause of 800 ms so that two requests cannot create two visitors. When the page closes, waiting requests use `sendBeacon`.

## Plugins

Plugins are off until you pass them. `matomoPlugins` has all five.

| Plugin | What it does |
| --- | --- |
| `mediaAnalytics` | Plays, progress and watched parts of HTML media, YouTube, Vimeo, SoundCloud, JW Player, Flowplayer and custom players |
| `formAnalytics` | Views, starts, submits, conversions, and time, changes and length for each field. Values are never sent. |
| `crashAnalytics` | Uncaught errors, rejections, `trackJsError` and `trackCrash`, with stack traces |
| `abTesting` | Experiments with targets, dates, shares, redirects and previews |
| `heatmapSessionRecording` | Clicks, movements, scrolling, page changes and form input for heatmaps and session recordings |

```ts
import { abTesting, createMatomo } from "@ownside/matomo";

const { matomo } = createMatomo({
  cloudId: "example.matomo.cloud",
  siteId: 7,
  plugins: [abTesting],
});
matomo.AbTesting?.create({
  name: "Checkout",
  variations: [
    { name: "blue", activate: ({ addStyle }) => addStyle(".buy{color:blue}") },
  ],
});
```

### Heatmaps and session recordings

**Recordings contain the page as the visitor sees it.** The content of frames is left out, and a `data:` address of a frame keeps only its media type. Text on the page is recorded unless an element has `data-matomo-mask`. Field values are replaced by stars unless the page allows them with `data-matomo-unmask`. Passwords, email addresses, phone numbers, hidden fields, fields with a personal name such as `lastname`, long numbers and values with an `@` stay hidden even then. `disableCaptureKeystrokes()` hides every text field.

Matomo's server decides what to record. The plugin fetches that answer from `plugins/HeatmapSessionRecording/configs.php` and reads only the JSON in it. The original loads this file as a script, so your server may not allow other origins to read it. In that case nothing is recorded. Allow the origin of your site with CORS, or pass the settings yourself:

```ts
import { heatmapSessionRecordingWith } from "@ownside/matomo";

const recorder = heatmapSessionRecordingWith({
  sessions: [{ id: 9, keystrokes: false, min_time: 5, sample_rate: 10 }],
});
```

Matomo has its own recording format, which differs from the rrweb events of Ownside's shared recorder. This package has its own recorder for that reason.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin two scripts by digest: a self-hosted `matomo.js` with the tracker only (`cf75a641…`), and the Matomo Cloud demo script with a newer tracker and the five plugins (`9224a489…`). Neither file names its version. The browser tests intercept all traffic, use synthetic accounts and mask times, generated IDs and device details. Test a real account before production use.

The two scripts treat attribution differently, and this package follows the newer one: a new visit without campaign parameters keeps the stored campaign until another site refers the visitor.

### Not included

- **Overlay.** The client recognises an administrator's Overlay session and does not track it, but the overlay itself is code that Matomo's server delivers, so it is not loaded.
- **Hooks as text.** The original evaluates tracker plugin hooks that are passed as text. Pass functions instead.
- **Tag Manager.** Containers are account code in a separate script.
- **Internal objects.** Helpers such as `HeatmapSessionRecording.utils`, `AbTesting.storage`, the rate limit object of Media Analytics and the debug modes are not exposed. Forms have no `formTrackerInstance` member.
- `setLinkTrackingTimer` has no effect, because it sets how long the original blocks a closing page. In current browsers `setCountPreRendered` has none in the original either, because its check looks for `hidden` on the document object itself.

### Tracker

- Excluded parameters, campaign parameters and the visitor ID are also removed from addresses when their names are percent-encoded, such as `%65mail`. The original compares names as they are written.
- Short requests use `fetch` instead of an image, so they need `connect-src` instead of `img-src` in a content security policy. Any answer counts as success.
- The original can block the page for a moment while it closes. This package does not.
- An unknown method in the initial queue is reported in the console and skipped. The original stops there. Later calls throw in both.
- A queued call to a plugin of a tracker, such as `["FormAnalytics.disable"]`, reaches every tracker. The original throws when a page has two.
- `Date.prototype` and the custom data objects that a page passes are not changed.
- `forgetConsentGiven` also deletes the consent cookie while cookies are disabled.
- An opt-out drops requests that wait in the queue of `queueRequest`. The original keeps them and sends them if the visitor opts in again.
- With `requireConsentForRestrictedData`, `forgetConsentGiven` also drops requests that wait with full data. The original still sends them.
- `sendQueuedRequests` is an addition.

### Media

- YouTube and SoundCloud players are measured through the messages of their frames, without the scripts that the original downloads from those sites. YouTube frames without `enablejsapi=1` are reloaded once with it.
- A SoundCloud player that was ready before Matomo started is not measured.

### Crashes

- A rejection without a reason is not reported. The original throws in its own listener.

### A/B tests

- A missing address parameter does not match an `equals_simple` target. The original throws.
- Variations that a page passes are copied, not changed.

### Recordings

- When one text node changes, only its own text is sent. The original sends the whole text of the parent, which can repeat masked text.
- Text that a script puts in a `textarea` is masked. The original sends it.
- Text in a `contenteditable` element is masked like an input, unless that element has `data-matomo-unmask`. The original sends what a visitor types there.
- A masked picture is also hidden in `srcset`, in the `source` elements of a `picture`, in `poster`, in SVG images and in the `style` attribute of masked elements. The original only hides `src`. Pictures that a stylesheet shows are recorded, because a stylesheet belongs to no single element.
- Text in a `script` or `noscript` element is always sent empty. The original sends it when a page adds it later or removes the element.
- `setMaxTextInputLength` shortens all text. The original shortens only numbers.
