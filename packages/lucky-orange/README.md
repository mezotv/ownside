# @ownside/lucky-orange

An experimental, independent implementation of the [Lucky Orange](https://help.luckyorange.com/) tag, with events, session recordings, behavior signals, live view, chat, surveys, announcements and invites. Bundle the ESM package with your application. It loads no remote code.

## Use the event handler

Import `luckyOrange` from `ownside` and add `luckyOrange(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **measurement** consent. All five standard events keep their names. Declared custom events are included.

Set `capture.webVitals` to `true` on the handler. Lucky Orange uses shared readings only when the site records the visit.

## Typed client

```ts
import { createLuckyOrange } from "@ownside/lucky-orange";

const orange = createLuckyOrange({ siteId: "a1b2c3d4", consent: false });
orange.consent(true);
orange.identify("customer-42", { name: "Ann", plan: "pro" });
orange.track("Signup", { plan: "pro", revenue: 12.5 });
await orange.flush();
```

`startRecording()` and `stopRecording()` control the recording of a site that records. `openMessenger()` and `closeMessenger()` control the chat window. `ready(task)` passes the `LO` object once it is complete.

By default the client downloads the settings of the site from `settings.luckyorange.com` as JSON. To avoid that request, copy the reply into `settings`. Later changes in the Lucky Orange dashboard then need a code change.

## Existing snippets

Remove the script element of the snippet and keep its queues. Call the installer once.

```ts
import { installLuckyOrange } from "@ownside/lucky-orange";

const handle = installLuckyOrange({ siteId: "a1b2c3d4" });
window.LOQ.push(["ready", (LO) => LO.events.track("Signup")]);
handle.consent(false);
handle.dispose();
```

The installer runs the entries of `LOQ` and of the older `_loq` queue (`custom` and `tag`), and exposes `LO` with `events`, `messenger`, `pages`, `privacy`, `recording`, `session`, `visitor` and `$internal`. Without `siteId` it reads `LOSiteId`, `__lo_site_id`, `__wtw_lucky_site_id` or the address of a script element that is still in the page. A second install returns the current handle. The installer throws if `LO` already exists.

## Data and consent

- `consent` defaults to granted. Pass `consent: false` to download nothing, send nothing and store nothing. Commands and `_loq` entries wait in memory until the first consent and run then. Withdrawal stops everything, sends nothing more, drops unsent data and removes the visitor cookies, the visitor, session and chat records and the tab ID. Commands after a withdrawal are ignored. An opt-out stays, and `dispose` keeps what is stored.
- A site can also require consent in its settings. Then `LO.privacy.setConsentStatus(true)` starts the visit after the settings have arrived. Visitors who send Do Not Track or who opted out are not followed, also when Shopify allows it. `LO.privacy.optOut()` also ends the current visit, like `setConsentStatus(false)`: it stops the recording, drops unsent data and removes the visitor. Only an explicit `setConsentStatus(true)` overrides that.
- With the Shopify integration, a visit starts only once `Shopify.customerPrivacy.userCanBeTracked()` answers `true`. A consent API that is missing or still loads counts as a refusal. A later refusal withdraws the consent.
- Events carry the page address, the title, window sizes, the visitor ID and what you pass. The visitor record also has the browser, the device, the referrer and campaign parameters. `identify` sends its values unchanged.
- A site that records sends the page structure, text, styles, clicks, pointer movement, scrolling, focus and window sizes, including shadow roots and frames of the same origin. The chat window is one of these frames, so its text is recorded too, as in the original. Rules around a frame, such as the class `lo-sensitive`, also hide its content. The `srcdoc` attribute of a frame is left out. A `data:` address of a frame keeps only its media type.
- Typed text is never recorded. Only the lengths of its words are. That includes the text that a text area starts with, and all text in `contenteditable` elements and in documents in `designMode`, even inside `lo-not-sensitive`. The chosen value of a list and the state of checkboxes and radio buttons are recorded, as in the original. Inside `lo-sensitive` elements the value of a list is scrambled. A `value` attribute is not recorded either. Text inside `lo-sensitive` elements is scrambled, and all text is if the site asks for it. `lo-not-sensitive` shows text again, also inside a `lo-sensitive` element, because the closest class counts, as in the original. `lo-sensitive` wins on the same element.
- HubSpot form answers contain personal data. They are captured only for the forms in `hubspotForms`, or for all with `true`. Messages about forms count when they come from the page itself or from a frame of its origin. A frame of another origin, such as a HubSpot call to action, needs its exact origin in `hubspotOrigins`, for example `["https://1234.hs-sites.com"]`. An address that is not an origin throws an error.
- In chat, operators see that someone types. `typingPreview: true` also sends each finished word before the message is sent, which the original always does.
- Data goes to `in.visitors.live`, web vitals and chat to `api-preview.luckyorange.com`, and data that the socket could not deliver to `pubsub.googleapis.com`. Change them with `hosts`.
- Cookies: `lo-uid` and `lo-visits` last two years. `lo-opt-out` exists after an opt-out. Local storage holds `lo-visitor`, `lo-session` and `lo-messenger`. Session storage holds `lo_tabId`, `lo_uTurnPageHistory`, `exitIntentFired` and `__lo_ins_reload_count`.

## Live view and chat

Both use a message server that expects the same secret from every visitor. Lucky Orange ships this secret inside the original script and can change it, so this package does not contain it. Without `realtimeSecret` live view and chat are off. Surveys, announcements and invites that need no operator still work.

To find the secret, open a page that still runs the original tag of a site with live view or chat. In the network panel of the browser, select the WebSocket connection to `realtime.luckyorange.com` and look at the first message that the page sends. It is an MQTT `CONNECT` packet, and the secret is its last text, after the visitor ID. If live view stops working, look again, because Lucky Orange can change it.

```ts
createLuckyOrange({ siteId: "a1b2c3d4", realtimeSecret: mySecret });
```

The messenger has a design, icons and texts of its own in a frame. It follows the colors, position, office hours, away message, questions and rules of the account.

## Integrations

Google Analytics, HubSpot, Optimizely and Shopify work when the account turns them on. Files of the other integrations could not be downloaded without such an account, so they are not included.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin build `8c7940a` of the tag and its messenger. They use synthetic settings. The browser tests intercept all traffic.

The cases compare all events of a page together, not how they are divided between messages. They mask times, random IDs and the realtime secret. They blank inline event handlers, the initial text of text areas, and labels and the page title under site-wide scrambling. They leave out how the original says goodbye to the message server after a refusal, and its requests for fonts, emoji and messenger pictures. The messenger page of the original ran without its style sheets, so its look, the phone layout and the recording of the chat window were not compared. Snapshots compare which texts are visible.

Not implemented:

- The heatmap viewer, which only the Lucky Orange dashboard opens.
- Special cases for the websites of Lucky Orange itself, and the old CORS proxy and `/ajax` requests of browsers without WebSocket.
- `super-scroll` and `Survey Thank You Button Converted`. The original contains them, but they never fire.
- Named color gradients in the messenger. It uses the plain accent color.

Known differences:

- The text that a page puts in text areas and editable elements is hidden like typed text. The original sends it.
- Attributes that show or speak a text, such as `title`, `placeholder` and `aria-label`, are scrambled on sensitive elements, and so are the contacts in `mailto:`, `sms:` and `tel:` links. The original sends most of them.
- Selectors never contain the value of a field or the source of a frame. For sensitive elements and content that visitors write, they use only the ID, class, name, role and type. The original can use any attribute.
- Shopify consent needs a clear answer from the consent API of the store, and does not override an opt-out or Do Not Track. The original starts after the event of the store alone.
- HubSpot messages from windows outside the page, and from frames of origins that the site does not name, are ignored. The original accepts them from any window.
- An opt-out ends the current visit. The original only sets a cookie and keeps recording until the next page load.
- The socket opens after consent. The original opens it before it knows the settings.
- The text of inline scripts is never recorded, neither in snapshots nor in later changes or the text of clicks. The original sends it.
- Inline event handlers, which are all attributes whose names start with `on`, are never recorded, and selectors of elements do not use them. The original sends their code.
- Text that changes later inside a sensitive element is scrambled, also if it is removed right away. The original can send it.
- Selected text is scrambled if any part of it is sensitive or if it was selected in a field. The original looks only at the start of the selection.
- The text and labels of clicked elements and submitted forms are scrambled inside sensitive elements and with site-wide scrambling. The original sends the first 50 characters. The name or ID of a form stays readable.
- Scrambling covers letters and digits of every script. The original covers Latin letters without accents, Hebrew and Arabic.
- A new recording sends the content of frames and shadow roots again. A frame is recorded from the first document that has loaded. Closed shadow roots that exist before the client starts are not recorded.
- Pointer paths start again after 500 points.
- The original throws an error when a page without recording closes, and on some survey pages. This package does not.
- When a visitor leaves soon after a click, the delay of that interaction is reported. The original misses it.
- Messages of the dashboard are accepted only from `luckyorange.com`. The element picker answers only that window, reports that it is ready once and sends no web vitals.
- The chat has a small set of emoji. A message that fails returns to the draft. An invalid email address shows an error. Announcements in the history have no reply field.
- Subscriptions to the message server go out in one packet. The original can use two. Beacons have a `Referer` header with the origin of the page, which the original sends from a blank frame without it. The `Origin` header has the same value in both.
- List values inside sensitive elements are scrambled. The original sends them.
- After a refusal the message server gets no goodbye. The connection closes, and the server clears the presence of the visitor itself.
- Consent, `flush` and `dispose` are additions.

Retries of the socket, Pub/Sub access and reconnection to the message server have unit tests, but no recorded comparison. How Lucky Orange shows data from this package was not tested.
