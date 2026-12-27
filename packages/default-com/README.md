# @ownside/default-com

An experimental, independent implementation of [Default](https://www.default.com)'s website pixel and Forms SDK. Bundle the ESM package with your application. The client sends visits and form answers to `https://api.default.com`, opens schedulers from `https://book.default.com` in frames and loads no remote code.

## Use the event handler

Import `defaultCom` from `ownside` and add `defaultCom(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. The handler manages startup, withdrawal and disposal. It skips named events and page views.

## Typed client

```ts
import { createDefaultCom } from "@ownside/default-com";

const client = createDefaultCom({ publicKey: "YOUR_PUBLIC_KEY" });
const result = await client.submitForm({
  formId: "signup",
  responses: { email: "person@example.com" },
});
client.on("meeting_booked", (event) => console.log(event));
```

- `submitForm` sends answers, then opens the scheduler or page that your workflow names. The result says whether Default accepted them.
- `scheduler.display(url, place, config, look)` opens a scheduler over the page or in an element, and returns a function that closes it.
- `on(event, handler)` follows `displayed`, `slots_ready`, `closed`, `meeting_booked`, `meeting_cancelled` and `meeting_timeout`, and returns a function that stops it.
- `recordFormInteraction` sends the value of a field before the submission, so that Default can prepare its answer.
- `setConsent` changes what the visitor permits. `flush()` waits for submissions. `dispose()` removes listeners, timers, frames and globals. Stored identifiers stay.

| Option | Default | Effect |
| --- | --- | --- |
| `publicKey` |  | The public key of your workspace. |
| `product` | `"pixel"` | `"forms-sdk"` behaves like Default's `sdk.js`: no page views and no recorded submissions. |
| `forms` | off | `{ scope, pictures }` records forms inside `scope`. See below. |
| `consent` | stored choice, else granted | `{ analytics, marketing }`. |
| `cookieless` | `false` | Keep sending submissions after a refusal of analytics, with IDs that last for the page. |
| `autoDisplayScheduler` | `true` | `false`, or `{ target, loader }` for a place in the page. |
| `endpoint`, `formsEndpoint` | Default's API | Use your own proxy. |
| `schedulerOrigins` | from `endpoint` | Origins whose schedulers may report events. |
| `schedulerHandoffVerifyKey` |  | Checks schedulers that another site handed over in the address. |
| `captureFormIds`, `excludeFormIds`, `pixelFormId`, `routedForms` |  | Choose and name the forms to report. |
| `identify` |  | Identify visitors where your account uses Website Intent. |
| `visitorId` | random | Provide the ID of a new visitor. |
| `brandFonts` | `false` | Load your scheduler's font from Google Fonts for messages about errors. |

## Existing snippets

Remove the script elements for `index.js` or `sdk.js` from `handshake.default.com` and install the client. It reads `window.__defaultPixel__`, waits up to five seconds for its key and provides `window.DefaultPixel` and `window.DefaultPixelSDK`.

```ts
import { installDefaultCom } from "@ownside/default-com";

const client = installDefaultCom({ forms: { scope: document } });
```

A second call returns the current handle. The installer throws if Default's script already runs. One installation serves both globals, and `product` selects whose behavior it has.

## Forms

Default's pixel records every form on the page. Here that needs `forms: { scope }`. Pass an element, or `document` for all forms including those in open shadow roots and frames of the same site.

- A submission sends all answers of the form. HubSpot, Marketo and Paperform forms are included.
- Fields are also sent **before** the visitor submits, each time one changes or loses focus, together with the other answers so far.
- Passwords, files and fields whose names suggest secrets or card details are left out. Forms with `data-default-ignore` are never read.
- For forms that Default does not know, their labels, field names and options are sent, but no answers.
- For these forms, and for a sample of the known ones, `pictures: true` also sends a picture with its fields covered. It is not drawn once the visitor has used the page.
- If your account matches a form to a scheduler, its own submission is held back until Default answers. Test this with your forms.
- Sign-in, account and checkout pages are skipped unless your account allows a form there.

## Data and consent

- `consent: { analytics: false }` means that the visitor has not answered yet. The client sends, stores and deletes nothing until `setConsent`, and permissions that wait in the snippet do not override it. `setConsent({ analytics: false })` stops all work, closes schedulers and deletes the IDs, the campaign memory and other stored values except the choice itself, also if consent was never granted on this page. It does so after `dispose()` too, while `dispose()` alone keeps them. Delivered data cannot be recalled.
- `marketing` controls Website Intent only. If only `marketing` is set before the visitor answers about `analytics`, it lasts for the page and is not saved, unless an earlier choice is stored.
- Default's own scripts keep sending submissions after a refusal. Set `cookieless: true` for that behavior.
- Page views contain the address with its query, the title, referrer, campaign parameters, user agent, visitor ID and session ID.
- Cookies last for a year on the widest possible domain: `_dflt_aid` (visitor), `_dflt_sid` and `_dflt_la` (session), `_dflt_lr` (whether marketing was reported) and `_dflt_consent`. Copies are in session storage, which also holds the pages checked for Website Intent as `_dflt_wi`. Local storage holds the campaign as `_dflt_attr` for 180 days, and times of catalog reports as `_dflt_catalog_skip:…` and `_dflt_form_picture:…`.
- Schedulers are frames of `book.default.com`, which follow Default's own rules for cookies.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin build `010d3d4d` of 25 December 2026: `index.js` (SHA-256 `3965566e…`), `sdk.js` (`18c8e784…`) and `form-capture.js` (`e6349ba4…`). The browser tests intercept all traffic, use synthetic accounts and schedulers, and normalize IDs, times and pictures. No request has been tested against Default's servers.

Not included:

- FingerprintJS, which derives the visitor ID from the device. An independent version would give the same ID only if it repeated every measurement of the library, and such an ID recognizes a visitor who has deleted all cookies. New visitors get a random ID in the format of Default's own fallback (`fb_…`). A visitor who deletes cookies counts as new. Pass `visitorId` to provide another ID. The library's sampled call to `m1.openfpcdn.io` is left out with it.
- Vector's script, which Default loads for Website Intent. Pass `identify` and use [`@ownside/vector`](https://ownside.dev/docs/integrations/vector) in it. Without it, Default is told that the partner is unavailable.
- `catalog-overlay.js`, an editor for Default's customers. It starts only from a launch token in the address and is not part of a visit.
- Workflows, enrichment, matching and the scheduler itself run on Default's servers.

Known differences:

- Fields that hold a CSRF token or a similar value of the site, such as `_csrf`, `_wpnonce` or a hidden `form_key`, are left out of every submission. The original sends them unless the name contains a word such as `token`. The form catalog still lists the names of these fields without values, because Default recognizes a form by its fields.
- Forms and pictures are opt-in, and a refusal stops all requests.
- FingerprintJS briefly adds a frame to the page, which makes the original scan forms a second time for new visitors. Its sampled counts of scans are higher there.
- The original sends the value of a password field if the field's name does not look like one. This package never does, also if a button shows the password as text, if the field is part of a custom element with an open shadow root, or if the page clears the form when the visitor presses Enter. Fields named `pass`, `pwd` or similar are left out whatever their type is.
- With `schedulerOrigins: []`, no origin may report events. The original then accepts all of them.
- Pictures are drawn by the browser, so their pixels can differ from the original's. The tests compare when they are sent, not how they look.
- To find Marketo handlers that a page added before the client, `Array.prototype.filter` is replaced during one synchronous call and then restored.
