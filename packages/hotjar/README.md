# @ownside/hotjar

An experimental, independent implementation of the [Hotjar](https://help.hotjar.com/) tracking code, with session recordings, heatmap data, surveys, invitations and user tests. Bundle the ESM package with your application. It loads no remote code.

## Use the event handler

Import `hotjar` from `ownside` and add `hotjar(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **measurement** consent. All five standard events keep their names. The handler forwards page views. Declared custom events are included.

The event API receives the name only. Declared fields stay out of this call.

## Typed client

```ts
import { createHotjar } from "@ownside/hotjar";

const recorder = createHotjar({ siteId: 4242, consent: false });
recorder.consent(true);
recorder.identify("customer-42", { plan: "pro", seats: 3 });
recorder.event("signup");
await recorder.flush();
```

`tag(tags)` tags the recording, `trigger(name)` starts surveys and recordings that wait for an event, and `stateChange(url)` reports a page view. Sites with automatic detection do not need `stateChange`. `inSample` tells whether this session is recorded. `setTracker` sends the visitor ID through a Google Analytics tracker.

Hotjar keeps the settings of a site inside its loader script. By default the client downloads `https://static.hotjar.com/c/hotjar-<id>.js` as text, reads the JSON in it and never runs it. To avoid that request, copy the JSON after `window.hjSiteSettings ||` into `settings`. Later changes in the Hotjar dashboard then need a code change. `extractSettings(script)` reads the JSON from a script that you downloaded.

## Existing snippets

Remove the part of the snippet that adds the script, and keep the queue and `_hjSettings`. Call the installer once.

```ts
import { installHotjar } from "@ownside/hotjar";

const handle = installHotjar();
window.hj("event", "signup");
handle.consent(false);
handle.dispose();
```

The installer reads `_hjSettings` and `hjSiteSettings`, runs the queue and replaces `window.hj`. These commands work: `event`, `identify`, `stateChange`, `tagRecording`, `trigger`, `ready`, `session_event` and `gaSetTracker`. `vpv` is accepted and has no effect, as in the original. A second install returns the current handle. The installer throws if the original script already runs.

## Data and consent

- `consent` defaults to granted. Pass `consent: false` to download nothing, send nothing and store nothing. Commands wait in memory until the first consent and run then. Withdrawal stops recording, removes surveys, drops unsent events and deletes the visitor and session cookies, the attributes from `identify`, the lists of seen surveys, the tab ID and the state of a user test. Commands after a withdrawal are ignored. `dispose` keeps what is stored.
- A recording contains the page structure, text, styles, clicks, pointer movement, scrolling, typing, clipboard actions without their content, window sizes, console errors and script errors. It includes shadow roots. Frames are recorded without their content, and their `srcdoc` attribute is left out, unlike in the original. A `data:` address of a frame keeps only its media type. Clicks in frames of the same origin are recorded.
- Typed values are masked. So is all text in `contenteditable` elements and in documents in `designMode`, unless the site records keystrokes, the element has `data-hj-allow` and the text holds no email address or long number. The chosen value of a list and the state of checkboxes and radio buttons are sent as they are, as in the original. Inside elements with `data-hj-suppress`, or where the site hides text, list values are masked and changes of checkboxes and radio buttons are not recorded. Add `data-hj-allow` to show a field. Fields whose names or values look personal stay masked. Other text stays readable, except long numbers and, if the site settings ask for it, digits and email addresses. Use `data-hj-suppress` or the settings of the site to hide more.
- `identify` sends the user ID and the attributes unchanged. Page addresses are sent as they are, with their parameters, so keep personal data out of them. Survey answers are sent as written. They carry the page address, and the visitor ID and attributes only if the survey connects them.
- A survey with screenshots sends the masked page with its first answer.
- Requests go to `ws.hotjar.com`, `content.hotjar.io`, `events.hotjar.io`, `in.hotjar.com` and `vc.hotjar.io`. Surveys and user tests also use `ask.hotjar.io`, `surveystats.hotjar.io`, `survey-images.hotjar.com` and `insights.hotjar.com`. Change them with `hosts`. An installation check with `tcvs_v2` reports to `tcvsapi.contentsquare.com`.
- Cookies: `_hjSessionUser_<id>` lasts a year and `_hjSession_<id>` 30 minutes. `_hjHasCachedUserAttributes`, `_hjUserAttributesHash`, `_hjDonePolls`, `_hjMinimizedPolls` and `_hjClosedSurveyInvites` appear when they are needed. Local storage holds copies of the survey lists, `_hjUserAttributes` and `hjActiveViewportIds`. Session storage holds `hjViewportId`, and keys for installation checks, user tests and heatmap screenshots.
- Visitors who send Do Not Track are not recorded, and their script errors are not sent. They can still see surveys. Bots and `http:` pages get nothing.

## Surveys, user tests and heatmap screenshots

The site settings decide which surveys appear. All question types, targeting rules, triggers, answer logic, invitations and page embeds work. The surveys use texts and a design of their own in a shadow root. Replace texts by language:

```ts
createHotjar({
  siteId: 4242,
  labels: { en: { next: "Continue" }, de: { next: "Weiter" } },
});
```

The page receives `hotjar-survey-event` events, as in the original. These events leave out what visitors wrote.

A visitor who arrives from a Hotjar user test gets the tasks of the test in place of surveys. A Hotjar user who opens the page from a heatmap can take a new screenshot. It is masked like a recording and goes only to the Hotjar window that opened the page.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin `modules.3b00393d397cfe9dd0bd.js` and its survey, invitation, notification, user test and retaker scripts. They use synthetic settings. The browser tests intercept all traffic.

The cases compare all events of a page together, not how they are divided between messages. They mask times and random IDs. They leave out inline event handlers and the receiver of the messages in a user test. They also leave out these parts of the original: its scripts and helper frame in the page, the numbers of these nodes, its font and icon downloads, its style elements and its consent text. On pages that show a survey they leave out how the survey was drawn.

Not implemented:

- Hotjar's reports about its own script, which go to `metrics.hotjar.io` and Sentry, and its performance measurements.
- The `cs_lite`, `one_app_tag`, `one_app_tag_dc` and `uch_routing` settings, which hand the site to a Contentsquare script. Such sites need that product.
- `hjDebug` logging, and the console warnings about wrong attributes.
- The survey editor's live preview, and the pages at `surveys.hotjar.com`, which Hotjar hosts.

Known differences:

- Script errors of visitors who send Do Not Track are not sent. The original sends them if the site captures the console.
- Text in editable elements is masked like the value of a field. The original sends it.
- `data-hj-suppress` also hides fields that have `data-hj-allow`, and labels such as `title` and `aria-label` on any suppressed element. A field for a password stays masked after the page shows what was typed.
- A field that becomes private before the visitor leaves it is masked. The original can send it.
- Inline event handlers are never recorded. The original sends their code.
- The end of a user test is announced only to the Hotjar page that started it. The original announces it to any page.
- Choices in lists, checkboxes and radio buttons are private inside suppressed elements. The original sends them.
- The text of a click leaves out every suppressed part, also when the clicked element itself is suppressed. The original sends it.
- Text that a page puts in a `script` or `noscript` element later is sent empty, as in the first snapshot. The original sends it.
- Survey answers carry the attributes from `identify` and the `hubspotutk` cookie only when the survey may connect answers with visits, like the user ID. The original always sends both.
- Digits of every script are masked. The original masks only 0 to 9.
- Changes to a hidden image do not send its address. The original sends it.
- The recorded style of a hidden image never contains an embedded `data:` file. The original cuts a background at the first semicolon, so the rest of an embedded image is sent.
- Scores are radio buttons. The original uses a slider for scores from 0 to 10.
- Custom survey styles that load a resource are ignored.
- An inline survey stays when another survey replaces the current one. The original removes it.
- In a user test, `Skip` always works. In the original it only works after an answer. The original also keeps an empty test in session storage after the last task, so that no survey appears in that tab. This package clears it.
- User tests and heatmap screenshots check the exact origin of the window that opened the page. Hotjar's internal test domains are not accepted.
- A recording can describe reordered elements with other steps than the original.
- The original adds one Optimizely listener for each page view. This package adds one in all.
- Between acceptance and the first connection, a later single event replaces an earlier one of the same kind, as in the original.
- Consent, `flush` and `dispose` are additions.

Socket retries, the four-hour session limit and the 30-minute idle limit follow the original's code and have no recorded comparison. How Hotjar shows recordings and answers from this package was not tested.
