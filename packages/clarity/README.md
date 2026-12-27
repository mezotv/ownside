# @ownside/clarity

An experimental, independent implementation of [Microsoft Clarity](https://learn.microsoft.com/en-us/clarity/), which records sessions, heatmaps and page insights. Bundle the ESM package with your application. The client sends events to `https://q.clarity.ms/collect` and loads no remote code.

## Use the event handler

Import `clarity` from `ownside` and add `clarity(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **measurement** consent. All five standard events keep their names. Declared custom events are included.

The event API receives the name only. Declared fields stay out of this call.

## Typed client

```ts
import { createClarity } from "@ownside/clarity";

const recorder = createClarity({ projectId: "abcdefghij", mask: [".account"] });
recorder.event("signup");
recorder.set("plan", "pro");
await recorder.identify("customer-42");
recorder.storage({ ads: false, analytics: true });
```

Recording starts when consent is granted and restarts on each route change. `upgrade(reason)` asks Clarity to keep the full recording. `metadata(callback)` returns the project, visitor, session and page IDs. `signals(callback)` receives the smart signals that Clarity detects. `pause` and `resume` hold back recording work.

Copy settings from your project's tag if it has any, such as `content`, `lean`, `mask`, `unmask`, `regions`, `drop`, `cookies` or `dob`. The script at `clarity.ms/tag/<project>` contains them. This package does not download it, so later changes in the Clarity dashboard need a code change.

## Existing snippets

Remove the remote loader and keep the queue stub. Call the installer once.

```ts
import { installClarity } from "@ownside/clarity";

installClarity({ projectId: "abcdefghij" });
window.clarity("event", "signup");
window.clarity("consentv2", {
  ad_Storage: "denied",
  analytics_Storage: "granted",
});
```

With a project ID, the installer replaces the project's tag. Without one, it runs a `start` command from the queue. These commands work: `start`, `stop`, `pause`, `resume`, `event`, `set`, `identify`, `consent`, `consentv2`, `metadata`, `signal`, `upgrade`, `time`, `hashText`, `dlog`, `maxMetric`, `schedule`, `measure`, `register` and `queue`. Commands that arrive before consent wait for it.

## Data and consent

- `consent` defaults to granted. Pass `consent: false` to wait for `consent(true)`: it records, sends and writes nothing, and deletes nothing. Calling `consent(false)` cancels uploads and the advertising pixel, sends nothing more and deletes Clarity's cookies, also those of earlier visits. A page that the back button restores stays unrecorded.
- Consent belongs to one tab. The site must call `consent(false)` in every open tab. A tab that did not get the call goes on, and can store data again.
- `storage`, `consent` and `consentv2` commands are Clarity's own controls. They only decide whether Clarity may keep cookies. **Recording continues without cookies.** Clarity also follows Google consent mode if the page uses it. A choice made with them before consent, or before a withdrawal, still applies after the next grant. A refusal of analytics storage deletes Clarity's cookies at once, also before consent and between two pages.
- Calls made while nothing is recorded wait for the next page: after a route change, while the recorder sleeps, and before consent. A withdrawal drops calls that wait, except choices about storage.
- A recording contains the page structure, text, styles, clicks, pointer movement, scrolling, form input, selections, script errors, load timing, contacted hosts and browser details. It includes frames of the same origin and open shadow roots. The `mask` setting applies in frames too, and the `srcdoc` attribute of a frame is left out. A `data:` address of a frame keeps only its media type. The original does neither.
- Text stays readable by default, except words with digits or an at sign. Field values are always masked. Set `content: false` to mask all text. Use `mask` and `unmask` selectors, or `data-clarity-mask` and `data-clarity-unmask` attributes, for parts of a page.
- Addresses are sent with their query. List parameters in `drop` to remove their values.
- `identify` hashes the ID with SHA-256 and masks the hint. A hint that you supply yourself is sent unchanged.
- `_clck` stores the visitor for a year and `_clsk` the session for a day. Session storage holds a tab ID in `_cltk`.
- Browsers that send Global Privacy Control are not recorded, as in the original.

## Optional features

- `fraud: true` reports checksums of edited field values and of text that matches `checksum` rules.
- `advertisingSync` requests `https://c.clarity.ms/c.gif` once ad storage is allowed, as the tag does. It defaults to `true`. Pass `false` to turn it off.
- `diagnostics: true` reports pointer types and the source of scripted clicks. It also records browsers that send Global Privacy Control.
- Microsoft's four add-ons for this version are included: chat events of LiveChat, Tidio and Crisp, and the use of tools that a page offers to browser agents. They start when an upload reply names them in a `MODULE` command. The `modules` setting starts them on every page. No add-on script is loaded. Tidio has no way to remove a listener, so its listeners stay after `dispose` and are ignored.
- A project can ask for page values through upload replies. The client reads global variables, elements and headings that the reply names. It never runs code from a reply.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin Clarity 0.8.78 and the tag of a documented sample project. The browser tests intercept all traffic. Most cases compare the merged events of all uploads. They mask times, random names, timing and device metrics, and browser versions. They do not compare the order of different event kinds or how events are divided between uploads.

Known differences:

- **The project's settings are not downloaded.** Clarity puts the choices of its dashboard, including the masking mode, into the tag as script code. This package never loads that script, so a later change in the dashboard has no effect. Copy the settings into the options, above all `mask`, `unmask` and `content`.
- A `MODULE` reply that names an unknown script is reported to the `report` address and has no other effect. The original loads the script.
- The script element that the original inserts for an add-on appears as a page change in its recording, and not in this one.
- `fraud` defaults to `false`. It is on in the original.
- The text of a click is masked like the strictest text inside the clicked element. The original uses the level of the element itself and can send masked text in it.
- Masking also covers combining marks and digits of every script. The original leaves the marks, and it recognizes personal data only by the digits 0 to 9.
- Text and image addresses that an `EXTRACT` reply asks for are masked like the recording, and so is the result of `hashText`. The original returns them unmasked.
- The text of an editable element (`contenteditable`) is masked like a field, unless you unmask it. The original sends drafts in plain text.
- Content that becomes private later, for example by a `data-clarity-mask` attribute that a script adds, is masked from then on. The original keeps the level from the first recording.
- The `mask`, `unmask`, `regions` and `checksum` selectors also find elements that are added or changed inside a shadow root after recording started. The original applies them there only when it first sees the shadow root, so a panel added later is sent unmasked.
- A `mask` selector also covers an element that starts to match because something else changed, such as the class of an ancestor in `.dark .panel`. The original keeps the level from the first recording.
- Where images are hidden, `poster`, `background` and the addresses in `style` attributes and animations are hidden too. The original only hides `src`, `srcset` and links. Pictures that a stylesheet shows are recorded, because a stylesheet belongs to no single element.
- Masking also covers `label`, `summary` and the `aria-` attributes that hold words.
- `drop` also covers parameters whose names are percent-encoded, such as `%65mail`. The original compares names as they are written.
- Uploads only go to the `upload` and `fallback` addresses of the settings. The original follows the address in the `_clsk` cookie, which any subdomain can write.
- A reply of more than 1 MB is not read.
- Forms with fields named like DOM members, such as `attributes`, are recorded. They stop the recording of the original.
- Extraction paths with nested lists return the named value. The original returns whole list items.
- The original marks a hidden image with a `data-clarity-loaded` attribute after it loads. This package records the mark without changing the page.
- The original avoids Zone.js for its listeners and stops following routes after 20 nested `pushState` calls. This package does neither.
- Local modules appear among the contacted hosts, and `scripts.clarity.ms` does not.
- Consent withdrawal, `flush` and `dispose` are additions.

Uploads after a network failure and the 128-page, two-hour and 10 MB limits follow the original's code. Only the page limit has a recorded comparison. How the Clarity dashboard displays recordings from this package was not tested.
