# @ownside/logrocket

An experimental, independent implementation of the [LogRocket](https://docs.logrocket.com/) browser SDK, with session recording, network, console and Redux capture, issues, conditional recording, guides and surveys. Bundle the ESM package with your application. It loads no remote code.

**Unlike the original, the package leaves out what visitors enter into fields and the bodies of requests and responses.** `recordInputs` and `recordBodies` turn them on. Visible text of the page is recorded, as in the original. See [data and consent](#data-and-consent).

## Use the event handler

Import `logrocket` from `ownside` and add `logrocket(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **measurement** consent. All five standard events keep their names. Declared custom events are included.

## Typed client

```ts
import { createLogRocket } from "@ownside/logrocket";

const recorder = createLogRocket({
  appID: "acme/shop",
  consent: false,
  recordInputs: ".search",
});
recorder.setConsent(true);
recorder.identify("customer-42", { email: "ada@example.com", plan: "pro" });
recorder.track("Signed Up", { plan: "pro", seats: 3 });
recorder.getSessionURL((url) => console.info(url));
await recorder.flush();
```

The options are those of `LogRocket.init()`. Property values are texts, numbers, booleans and lists of one of these. `captureException` and `captureMessage` report issues. `startNewSession()` begins another recording, for example after a sign-out. `flush()` sends what is recorded so far. `uninstall()` stops for the life of the page, and `dispose()` also removes the client's listeners. A wrong application ID throws.

## Existing snippets

Remove the script element and call the installer before the code that uses `LogRocket`.

```ts
import { installLogRocket } from "@ownside/logrocket";

const handle = installLogRocket();
window.LogRocket.init("acme/shop", { release: "1.4.0" });
window.LogRocket.identify("customer-42");
handle.setConsent(false);
handle.dispose();
```

- Calls from before `init()` wait, up to 1,000 of them. A second install returns the current handle.
- Pass `scriptUrl` if the snippet loaded the script from another LogRocket domain. The address selects the ingestion server, as in the original. For a proxy, set `serverURL` and `statsURL`, or `ingestServer`. An address for the second script has no use here, because there is none.
- A wrong application ID goes to `reportError()` and does not stop the page. An existing `window.LogRocket` comes back on `dispose()`.

## Data and consent

- `consent` defaults to granted. Pass `consent: false` to record, send and store nothing until `setConsent(true)`. Starting this way deletes nothing. Calling `setConsent(false)` stops recording, puts patched browser functions back, removes guides, drops unsent events and deletes everything that is listed under storage. A new grant starts a new session. `consent()` is another name for `setConsent()`. The last `identify` applies again after a grant, unless `startNewSession()` came after it. Requests on their way are cancelled when consent ends or on `dispose()`. Events, messages and errors from that time are dropped.
- Consent belongs to one tab. The site must call `setConsent(false)` in every open tab. A tab that did not get the call goes on, and can store data again.
- A recording contains the page structure, text, styles, images as addresses, clicks, pointer movement, scrolling, window sizes, page addresses, console output, script errors, requests with headers, resource timing and Web Vitals. It includes shadow roots. The page inside a frame is recorded only by a LogRocket installation of its own, see [Apps and frames](#apps-and-frames).
- `recordInputs: true` records what visitors enter, as the original does. A selector such as `recordInputs: ".search"` does so only for fields that match or are inside a match. Without it, input fields, text areas, lists with their options and editable elements are treated like elements with `data-private`: their size is recorded, but not their content, changes, or the target of clicks on them. Input buttons are recorded. A field is judged when it is first recorded and when its own attributes change.
- Passwords, payment cards (`autocomplete` with `cc-`), one-time codes (`autocomplete="one-time-code"`), tokens of the site such as CSRF tokens, and hidden fields are never recorded, whatever the options say. This includes a password that the page shows by changing the type of its field.
- `recordBodies: true` records the bodies of requests and responses. Without it, sanitizers still see the bodies, but what they return as a body is dropped. Names and errors of GraphQL operations, body conditions and the audit of personal data need the bodies. A body contains what the page sends, including passwords.
- Headers, page addresses, console output and Redux data are recorded without an option. Remove personal data from them with the sanitizers. Text that the page repeats outside of a field is recorded too.
- Mask more of the page with `dom.inputSanitizer`, `dom.textSanitizer` and `dom.imageSanitizer`, with `data-private` and `data-public` attributes, or with the lists in `dom`. `dom.isEnabled: false` leaves the page content out.
- Change or drop requests with `network.requestSanitizer` and `network.responseSanitizer`, and addresses with `browser.urlSanitizer`. The resource timing of the browser has its own events, which `urlSanitizer` does not reach in the original either.
- `identify` sends the user ID and the traits unchanged.
- Uploads go to `https://r.logrocket.io/i`, reports about the recorder to `/s`, and guide progress is read from `/v1/guide-state`. The IP address is stored unless `shouldCaptureIP` is false. `shouldSendData` can hold every upload back.
- Cookies: `_lr_tabs_-<appID>` holds the session and `_lr_hb_-<appID>` the time of the last sign of life, both for a day. With `rootHostname` they carry a prefix and cover the subdomains.
- Local storage: `_lr_id_` holds the anonymous visitor ID, and `_lr_misc_<appID>_…` the progress of guides. Session storage: `_lr5_`, `_lr_dat_` and `_lr_net_` carry the session and unsent events to the next page. `__lr_navigation_history_v1` holds up to 100 full page addresses of the tab, with their queries. A cookie takes the place of `_lr5_` where session storage is not available.

## Redux

```ts
const store = createStore(
  reducer,
  compose(
    applyMiddleware(recorder.reduxMiddleware()),
    recorder.reduxEnhancer({
      actionSanitizer: (action) =>
        action.type === "auth/token" ? null : action,
      stateSanitizer: (state) => ({ ...state, auth: undefined }),
    })
  )
);
```

Use one of the two. The types are structural, so the package does not depend on Redux.

## Conditions, guides and surveys

The ingestion server decides what a page records and shows. The package applies its answer:

- recording conditions, filters and triggers, with the lookback before a condition is met
- limits per tab and per type of data, sampling, quotas, suspension and blocking
- references that replace repeated request bodies, and the audit of personal data in fields
- guides and surveys: messages, tooltips, banners, all ten question types, display conditions, schedules, delays, previews and progress that follows a visitor who signs in

Guides appear in a shadow root under `_lr_guides_root`. They contain text, images and links from LogRocket. The package builds them from data and runs no code from the server.

## Apps and frames

The page joins the session of a LogRocket mobile SDK when it runs inside a web view, with the current and the older protocol. Requests of the Cordova HTTP plugin in Ionic apps are recorded. `mergeIframes`, `parentDomain` and `childDomains` join frames, including those of another origin.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin version 27.203.0 of both LogRocket scripts. There are 76 of them, all recorded from the original with synthetic accounts: 27 for guides and surveys, 14 for returning pages, web views, Ionic, durations, limits and usage reports, and 35 for everything else. The harness decodes the uploads and compares every event. The browser tests intercept all traffic.

These differences are known:

- **Survey previews.** The original shows any text from the `logrocket_preview` parameter of a page address as a survey, so a link can put words and links of a stranger on the site. Here previews need `allowGuidePreview: true`. The address parameter `logrocket_survey_preview`, which selects a survey of the account, works without it.
- **Frames.** Only the page around a frame can name its session, and with `childDomains` that page has to introduce itself before it receives the session. The original accepts a session from every allowed frame, and sends its own to any page around it.
- **Bodies that nobody reads.** The original reads every response body to its end. Here a body is read when `recordBodies` or a `responseSanitizer` needs it, and only up to 4,194,304 characters. A sanitizer gets a longer body cut short. Replies of the ingestion server are read up to 5 MB.
- **Masked text.** Text that a visibility filter reports leaves out what the recording leaves out. The original sends it unmasked. The attributes `aria-braillelabel`, `aria-placeholder`, `aria-roledescription`, `aria-valuetext`, `label` and `summary` are masked like `aria-label`.
- **Forms.** Fields that are named like a DOM member, such as `matches`, change nothing. In the original they can stop the recording or a mask.
- **Fields and bodies.** The original records them unless the page masks them. Here they need `recordInputs` and `recordBodies`, and passwords, payment cards, one-time codes, tokens of the site and hidden fields stay out in every mode. All reference cases turn both options on. Unit and browser tests cover the defaults.
- **Frame documents.** The original records the `srcdoc` attribute of a frame, which holds a whole page that no privacy setting masks. Here it stays out.
- **Documents in addresses.** The original records the whole `data:` address of a link, `object` or `embed`, including the text of the document in it, which no privacy setting masks. Here only the media type stays, such as `data:text/html`. Pictures in such an address follow the image rules, and an SVG counts as a document. `data-private` on the element leaves out the whole address.
- **Pictures of masked elements.** The original records the pictures in the `style` attribute of a masked element, its `poster`, the address of a masked video, and the `source` elements beside a masked image. Here they stay out. `imageSanitizer` covers `img` elements with their `picture`, as in the original, and no background pictures. Pictures that a stylesheet shows are recorded, and resource timing still lists the address of every file that the page loads. `network.requestSanitizer` can remove those.
- **Queue.** Events are encoded on the main thread in slices of 5 ms. The original uses a worker, and events from the moment of an unload can be lost in it. Here they are sent.
- **Fetch.** The page's request starts at once. The original first waits for its own work, so it records a request differently that is aborted immediately.
- **Redux.** The state is read when the action happens. The original can read it later, after further actions.
- **Errors.** An `error` listener takes the place of `window.onerror`. Functions that are passed on as callback arguments are not wrapped.
- **IDs before `init()`.** `threadID` and `tabID` are undefined until recording starts. The original has them as soon as its second script is loaded.
- **Debug switch.** The `window._lrDebugState` switch, which prints internal messages to the console, has no effect.
- **Self-monitoring.** The original reports its own failures to `e.logrocket.com`, including failures to load guide progress. This package has no such service, and the comparison leaves these requests out.
- **Reported configuration.** The original sends the source text of one of its internal objects along with the options. The package leaves it out, because it contains vendor code.
- **Selectors.** Click selectors of filters and guides are parsed. The original compares the raw text character by character, so it also accepts some paths that do not fit the selector.
- **Stored scroll depth.** The state for the next page of a tab names scrolled elements by address and path, where the original uses a hash. Cookies and other stored fields have the same names.
- **Messages.** Texts for the console and LogRocket's debug log are our own. Errors that the page can catch, the quota texts in `sessionURL`, and notes in recorded request bodies have the original text, because code can depend on it.
- **Guide icons** are own drawings of the same size.

As in the original, user traits do not reach the display conditions of guides, and list parameters of Ionic requests are reported as invalid.

The comparison does not check these points:

- The order of pointer moves, first input delay, metrics, resource timing, filter matches and debug messages. Timers or the browser decide it. Their content is compared.
- The number of uploads and the exact times. Usage reports, which one in 2000 uploads sends, are compared in a case that sends them each time.
- Page mutations in most guide cases. Those compare the finished markup and styles instead.
- Behavior of the real ingestion server and dashboard, real mobile SDKs and real Cordova plugins. The cases use synthetic answers.
- Browsers other than Chromium. Safari and Firefox lack some of the events that the package records.

Watch a few recordings in your own LogRocket project before you replace the original in production.
