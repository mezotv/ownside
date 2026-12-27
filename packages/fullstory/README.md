# @ownside/fullstory

An experimental, independent implementation of the [Fullstory](https://developer.fullstory.com/browser/getting-started/) browser script, with session recording, events, properties, identity, console and network capture. Bundle the ESM package with your application. It loads no remote code.

## Use the event handler

Import `fullstory` from `ownside` and add `fullstory(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **measurement** consent. All five standard events keep their names. Declared custom events are included.

## Typed client

```ts
import { createFullStory } from "@ownside/fullstory";

const recording = createFullStory({
  organization: "o-1A2B3C-na1",
  consent: false,
});
recording.consent(true);
recording.identify("customer-42", { displayName: "Ann", plan: "pro" });
recording.track("Order Completed", { total: 12.5 });
const link = await recording.getSession();
await recording.flush();
```

`setUserProperties` and `setPageProperties` add properties. `anonymize` signs the visitor out. `shutdown` and `restart` stop and continue the recording, and `start` begins one that waits because of `captureOnStartup: false`. `observe` reports starts and stops, uploads (`internal/bundle`) and changes of the visitor (`internal/user`), and `log` adds a message to the replay.

The client downloads the settings and the privacy rules of the account from `edge.fullstory.com` as JSON. Without these rules nothing is recorded.

## Existing snippets

Remove the script element of the snippet and keep its queue. Call the installer once.

```ts
import { installFullStory } from "@ownside/fullstory";

const handle = installFullStory({ organization: "o-1A2B3C-na1" });
window.FS("trackEvent", {
  name: "Order Completed",
  properties: { total: 12.5 },
});
handle.consent(false);
handle.dispose();
```

The installer runs the calls in `FS.q` and then answers `FS`, including the names that end in `Async`, the older functions such as `FS.getCurrentSessionURL` and `FS.shutdown`, and `_fs_shutdown`. Without options it reads the globals of the snippet: `_fs_org`, `_fs_host`, `_fs_capture_on_startup`, `_fs_run_in_iframe`, `_fs_is_outer_script`, `_fs_skip_iframe_injection`, `_fs_cookie_domain`, `_fs_replay_flags`, `_fs_tab_id`, `_fs_use_socket`, `_fs_disable_resume` and the hosts of single services. A function with another name works too: the name comes from the option `namespace`, from the attribute `data-fs-namespace` of a script element that is still in the page, or from `_fs_namespace`. `window.FS` then stays untouched. A second install returns the current handle. The installer throws if the original already runs.

## Data and consent

- What visitors type is masked unless you turn it on, unlike in the original. By default, text and `value` attributes of input fields, text areas, lists with their options and editable elements are replaced the way Fullstory masks an element. `recordInputs: true` records them as the original does, and a selector such as `recordInputs: ".search"` does so only for the fields that match or are inside a match. Fields for passwords, also after the page shows what was typed, for payment cards, hidden fields and what the account excludes or masks stay protected in both modes.
- Text in an editable element stays masked inside `fs-unmask` too. Elsewhere the closest rule counts, so `fs-unmask` shows a part of a masked element, as in the original. Nothing shows a part of an excluded element.
- A masked field still shows the length and line breaks of its text, and whether a box is checked. Labels of input buttons are masked too. Text that the page itself repeats outside of the field is recorded, and so are documents in `designMode`.
- `consent` defaults to granted. Pass `consent: false` to download, send and store nothing. Calls wait in memory until the first consent and run then. Withdrawal ends the recording and drops unsent data. Calls that still wait for an answer are rejected. It also deletes the visitor, session and consent cookies with their copies, saved bundles and the tab ID. A frame that joined the page around it leaves these to that page. The cookie for previews stays, and `dispose()` deletes nothing.
- `setElementConsent` is the consent that Fullstory knows. It only reveals elements that the account records with consent.
- A recording contains the structure, text and styles of the page, clicks, pointer movement, scrolling, window sizes, selections and page addresses, and typed text with `recordInputs`. Frames of the same origin and shadow roots are included. The account decides which elements are excluded or masked. A mask around a frame also applies inside it, if the origin is the same. It does not reach into a frame of another origin that joins the recording through `parentOrigins`. Mask the content in the page inside that frame, or exclude it there. Inline event handlers and the `srcdoc` attribute of a frame are never recorded, and a `data:` address keeps only its media type.
- Elements with `fs-exclude` or `fs-mask` are always protected. Canvases are left out unless the account turns them on. A masked canvas records its shapes with all text replaced, and nothing that copies pixels. Pixels that a page moves from a masked canvas to an open one with `getImageData`, an `ImageBitmap` or an `OffscreenCanvas` are not recognized. Exclude both canvases in that case.
- Attributes that the page writes, such as `placeholder`, `aria-label`, `title` and the options of a `datalist`, are recorded, also on masked fields.
- Excluded and masked elements keep their attributes, as in the original. Only the attribute rules of the account remove them. The `value` attribute of an excluded field is always masked.
- Console messages, errors, request addresses, headers and bodies, animations and copies of images are recorded when the account turns them on. Bodies follow its field lists.
- Addresses lose what the account names. The first address, frame addresses and addresses in messages also lose their fragment and all values of parameters.
- Data goes to `rs.fullstory.com`, or to the region at the end of the organization ID, such as `rs.eu1.fullstory.com`. `host` names a relay, and `hosts` replaces single services. `useSocket: true` or `_fs_use_socket` sends page views and recordings over a WebSocket to the same host.
- Cookies: `fs_uid` lasts a year and `fs_lua` 30 minutes. `fs_cid` exists after element consent, `_fs_dwell_passed` for accounts that wait before they record, and `fs_preview_` with the organization ID for previews. Local storage holds copies, resend entries (`_fs_songs:`) and waiting bundles (`_fs_bundle:`). Session storage holds `_fs_tab_id`.

## Frames

A page that is itself in a frame joins the recording around it if it can read every page up to the top. Otherwise it is not recorded. `frame: "separate"` records the frame on its own.

A recording across origins needs the agreement of both pages. Each names the exact origins that it trusts:

```ts
// In the frame, on https://pay.example.com
createFullStory({
  organization: "o-1A2B3C-na1",
  frame: "join",
  parentOrigins: ["https://www.example.com"],
});

// In the page around it, on https://www.example.com
createFullStory({
  organization: "o-1A2B3C-na1",
  frameOrigins: ["https://pay.example.com"],
});
```

- Without `parentOrigins` a frame does not join a page of another origin and sends it nothing. That also holds for `frame: "join"` alone and for `_fs_run_in_iframe`. Without `frameOrigins` a page does not answer frames of other origins.
- An address that is not an origin throws an error, so a typing mistake trusts nobody.
- A frame that joins another origin downloads the settings and privacy rules of its own organization and applies them. The page around it only supplies the IDs of the session. It cannot turn on capture, remove a mask or give consent for elements. If the settings do not arrive, nothing is recorded.
- A page of the same origin is trusted completely. Its settings and consent apply in the frame, because it can read the frame anyway.
- `skipFrames` only stops the recording of frames from outside.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin the script with the SHA-256 `f658abd152b69755b297395dbaa5a18cb0c213e54662dc34ee4878afa28c5a36`. They use synthetic accounts. The browser tests intercept all traffic.

The cases compare events by frame and kind, not how they are divided between bundles or how kinds follow each other. They mask times, random IDs, the address salt, the user agent and the slopes of pointer paths. They leave out:

- Events in which the original measures itself (kind 78), and its own uploads in the request log.
- Performance entries (kind 57), except in one case. That case leaves out layout shifts, long tasks, long frames, event timing and resources of the test page, and it removes repeated entries.
- The order of performance entries, requests and element sizes, which varies in the original.
- The script element that the original adds to frames.
- Pointer movement in the case for rage clicks.

All cases turn `recordInputs` on, and their synthetic account masks the `value` attribute of excluded and masked fields on both sides. Unit tests cover the default. The cases leave out inline event handlers, and outlined text and copied pixels on a masked canvas. The WebSocket cases use a synthetic service. They compare the kinds, order and content of messages, but not how many there are.

The case for closing a page compares the saved bundles and not the beacons. The cases for the page cache, visibility and synthetic input only show that events by scripts are ignored.

Not implemented:

- The preview banner (`/s/fspreview.js`) and `/rec/integrations`. Both deliver code, and the second is written for each account.
- The bridges to native apps, which need an app that could not be tested.
- Reports about failures of the script itself (`/rec/except`) and its test of web workers, which only serve Fullstory.
- Resource hashes on `http` pages, where browsers offer no hash function. These resources are not uploaded.
- Shadow roots of the old polyfill, `_fs_ready`, which the original never calls, and `_fs_asset_map_id`.
- These globals of the snippet: `_fs_delay_on_interaction`, `_fs_force_local_resources`, `_fs_network_budget`, `_fs_scrub_nav_light`, `_fs_pagestart`, `_fs_transport`, `_fs_request` and `_fs_beacon`. They tune the original script, call back into the page or replace how it sends data.
- The observer type `internal/error`. It is accepted but never reports, as in the original.

Known differences:

- Frames of another origin join only if both pages name each other. The original joins any page around it, uses the settings that this page sends, and answers any frame.
- A mask or exclusion applies to all changes that were not written yet, also those from before it in the same batch. The original can send the text of such changes.
- On masked canvases the text of all drawing calls is replaced, and copied pixels and the `data:` and `blob:` addresses of drawn images are left out. The original masks only some calls.
- Inline event handlers are never recorded. The original sends their code.
- Login details are removed from every address. The original sends them.
- Rules of the account for parameters and queries also find escaped names, such as `%65mail=` for `email=`. The original compares only the text as written.
- Console messages are cleaned of addresses first and of emails second, and addresses without a scheme, such as `//host/path?token=…`, count too. The original replaces emails first, which cuts an address in two, so parameters after an email stay.
- Fields that were once for a secret stay excluded when their type changes.
- Card fields are excluded wherever `cc-` stands in `autocomplete`, as in `billing cc-number`. The original looks only at its start.
- An upload that is still being compressed when consent is withdrawn is not sent.
- Typed values need `recordInputs`, and the `value` attribute of excluded and masked fields is masked. The original sends both unless a rule of the account prevents it.
- A request or reply body that is a single JSON string, number or boolean is redacted when the account allows only some fields. The original sends it.
- A socket reply of an unexpected kind counts as a failure and is sent again.
- Excluded canvases are not recorded, and masked canvases get no screenshots.
- The uploads of this package are not in the request log. GraphQL requests that can be cancelled are recorded without the extra wait of up to five seconds.
- `logAsync`, `setConfigAsync`, `sourceAsync`, `setPageAsync` and `statAsync` resolve without an argument. In the original the first three reject and the others never settle.
- The globals of the snippet stay writable.
- A `shutdown` right after a change of the user, before the new recording begins, stops the recording until `restart`. The original rejects `shutdownAsync` there and records again, and after `shutdown` it still asks for the settings.
- Consent, `flush` and `dispose` are additions.

Repeated uploads after failures have unit tests, but no recorded comparison. How Fullstory shows data from this package was not tested.
