# @ownside/pendo

An experimental, independent implementation of the [Pendo Web SDK](https://web-sdk.pendo.io/), release 2.356.1. It covers identity, events, autocapture, guides and their triggers, polls, the resource center, segment flags, frames and the public API. Bundle the ESM package with your application. It loads no remote code.

## Use the event handler

Import `pendo` from `ownside` and add `pendo(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. All five standard events keep their names. The handler forwards page views. For custom events, include `shareWith: ["pendo"]` in the declaration.

## Typed client

Create the client after the visitor grants permission, or pass `consent: false` until your consent tool answers. Then call `consent(true)` or `consent(false)`. Creating a client adds nothing to `window.pendo`.

```ts
import { createPendo } from "@ownside/pendo";

const client = createPendo({
  apiKey: "YOUR_PUBLIC_APP_ID",
  autocapture: "#app",
  config: { dataHost: "data.pendo.example.com" },
  options: {
    account: { id: "account-1", plan: "pro" },
    visitor: { id: "user-1", role: "admin" },
  },
});
client.track("Order Completed", { total: 42.5 });
client.showGuideById("GUIDE_ID");
await client.flush();
```

`options` takes the options of `pendo.initialize` under their documented names. Put options that have no type yet in `options.settings`. The client also has the guide functions of `window.pendo`, such as `onGuideAdvanced`, `getActiveGuide` and `findGuideByName`.

`flush()` sends waiting events and resolves when they were delivered or kept for a retry. `dispose()` removes every guide, listener, timer and patched method.

## Existing snippets

Keep Pendo's queue and your calls, and remove the code that loads `pendo.js`. Call the installer once.

```ts
import { installPendo } from "@ownside/pendo";

const installation = installPendo({
  apiKey: "YOUR_PUBLIC_APP_ID",
  autocapture: true,
  config: { dataHost: "data.pendo.example.com" },
});
```

It runs the calls in `pendo._q` and fills in the same `window.pendo` object. A second call returns the first installation. It throws when Pendo itself is already loaded.

If the page sets `window.pendo_options`, Pendo starts from it without a call of `initialize`. As in the original, these options replace those of a later `initialize`, also for the visitor. With the setting `disableAutoInitialize`, Pendo starts from neither these options nor the queue, and waits until the page calls `initialize`.

## Account settings

Pendo builds the settings of your application into its `pendo.js`. This package never requests that file. Copy the settings that you need into `config`, under the same names.

| Setting | Purpose |
| --- | --- |
| `dataHost`, `contentHost` | Where events go, and where guides and their content come from. The defaults are `app.pendo.io` and `cdn.pendo.io`. |
| `allowedText`, `excludeAllText`, `htmlAttributes`, `siblingSelectors` | What autocapture may read, and how it tells elements apart. |
| `cookieConsentCollection` | The consent tiers that `updateCookieConsent` chooses from. |
| `guides`, `guideMarkdown`, `formValidation`, `guidePollAutoAdvance` | Optional parts of guides. |
| `requestSegmentFlags` | Load the segment flags of the visitor. |
| `enableSignedMetadata` | Accept metadata from a signed token. Unsigned metadata is accepted too, as in the original, also with `requireSignedMetadata`. |
| `guideValidation` | Compare the content of each step with its checksum. A guide that does not match is not shown, and `onError` hears about it. |
| `disablePendo` | Do nothing. |

Guides, their order, themes and throttling come from the guide service at run time, as data.

## Data and consent

- `consent: false` as a start option means that the visitor has not answered yet. Pendo sends, stores and deletes nothing, so a returning visitor keeps their identity when you call `consent(true)`.
- Without consent, calls are dropped. Repeat `identify` and similar calls after a grant. Three things are kept: the options of `initialize`, the tiers of `updateCookieConsent`, and `stopSendingEvents()`.
- An explicit `consent(false)` removes what this and earlier visits stored for Pendo on this origin, also when consent was never granted and after `dispose()`: storage names and cookies that start with `_pendo_`, tab storage that starts with `pendo_` or `_pendo_`, `previous_page_loads`, and the guide database of the application. This includes other Pendo applications on the same origin.
- Each open tab needs its own `consent(false)`. Another tab goes on and stores its data again.
- Withdrawal closes guides, stops all work, and deletes the stored identity, session and unsent events. Guides, steps and functions that the page kept do nothing afterwards. A new grant creates a new anonymous visitor unless the options name one. Delivered events stay with Pendo.
- Use `consent(false)` to withdraw permission. `pendo.stopSendingEvents()` only stops events, as in the original: guides still load and show, and storage is still used. It drops events that wait or failed before, so nothing is retried. It works before `initialize` too, and stays in force after a new grant until `startSendingEvents()` or `teardown()`.
- `updateCookieConsent` works inside this permission and can only narrow it. Waiting events that the new tiers do not allow are dropped. The chosen tiers hold for later grants until `teardown()`. A tier without guides closes them and requests none.
- When the page sets `guides.disabled`, that choice wins over `setGuidesDisabled()`, and a tier cannot turn guides on against it. The older option `disableGuides` does not win: both can change it, as in the original.
- Autocapture is off by default. Pass a selector for a part of the page or `true` for all of it. It sends clicks, focus, submits and changes with the text and attributes of the elements. Use `excludeAllText`, `allowedText` and the `pendo-ignore` class to limit it. It does not send what visitors type into fields, text areas and editable elements (`contenteditable`). `pendo.getText` returns all text of an element, also from editable ones.
- Rules in your Pendo account (event properties) can read chosen elements and page variables, including visible fields. Hidden fields, passwords, payment cards, one-time codes and tokens of the site such as CSRF tokens are always skipped, also a password that the page shows. The same holds for prompts of AI agents and for the `value` attribute in clicks.
- Page loads are always reported, with the address. Use `sanitizeUrl`, `queryStringWhitelist` or `location.transforms` to shorten it.
- Names in storage start with `_pendo_` or `pendo_`. The package uses web storage, or cookies when `cookieDomain` is set. `disableCookies`, `localStorageOnly`, `disablePersistence` and `storage.allowKeys` limit this.

## Optional features

| Option | Purpose |
| --- | --- |
| `helpProviders` | Chats and help centers that the resource center opens: Zendesk, Intercom, Drift or a page in a frame. Load their own scripts yourself. |
| `options.guides.globalScripts` | Your own functions that run with guides: before a step shows, after it shows, and when the visitor moves on. They replace the scripts stored in your Pendo account. |
| `options.events` | Listeners such as `ready`, `guidesLoaded` and `validateGuide`. |
| `onError` | Hear about problems, such as a guide that could not load. |

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin Pendo 2.356.1 with synthetic accounts and compare 121 browser scenarios with the original. All traffic is intercepted. Times, durations and generated IDs are masked. Except for one, the cases turn off `preferMutationObserver` for guides, so that both versions check the page on the same schedule.

### Not included

- **Code from the account.** Guide scripts, `globalJsUrl`, and guides with their own HTML or JavaScript, including older What's New content, do not run. Use `globalScripts`.
- **The old launcher widget.** Its HTML comes from the account. Its extensions, including command extensions, only attach to that widget.
- **Vendor tools.** The visual designer, debugger, preview and live preview, the script that checks Intercom IDs, and the frame messages of these tools.
- **Script injection into frames.** With `autoFrameInstall` Pendo adds its own script to frames. Install this package in each frame instead. Frames that have it share identity and guides, also with frames that still run the original.
- **Session replay.** The script has no recorder. Replay is a separate product. Only its consent choice is read.
- **Agent analytics from network traffic.** Conversation presets and agents tracked through requests are skipped by the bundled plugin itself. Agents described by selectors work.
- **Reports about the script itself.** Performance metrics and `errorlog` requests describe Pendo's script. Problems go to `onError`.
- **Internal exports.** `Sizzle`, `_`, `Zlib`, `dom`, `BuildingBlocks`, `designerv2`, the module loader, message bus, buffers, cookie helpers and deprecated functions without effect are not on `window.pendo`. `validateEnvironment` lists no plugins or errors. `validateLauncher` and `validateGlobalScript` have nothing to check. The old launcher functions, `flushEventCache` and the debugging functions are there without effect.
- **Members that are missing.** `pendo.loadResource` loads any script by address, and this package loads no remote code. `pendo.removeBadge` takes an internal object; use `removeAllBadges`. `step.render` is an internal drawing step; use `show`. `pendo.url` has only `get` and `externalizeURL`.
- **Settings without effect.** `guides.ejectOnTimeout` drops guides when the original runs out of its own time slices, which do not exist here. `guides.tooltip.arrowSize` only applies to guides with their own HTML and to the old launcher.

### Differences

- Frames that are not on the origin of the page, on a Pendo host or in `allowedOriginServers` cannot join it, and a frame does not join a page around it from such an origin. The messages name the visitor. The original only checks this with `enforceAllowedOriginServers`, which has no effect here. List your own origins in `allowedOriginServers`, on both sides.
- `stopSendingEvents()`, a refusal of the server (status 451) and a smaller consent tier also stop retries of earlier events. The original goes on with them.
- Event properties, prompts and clicks leave out hidden fields, payment cards, one-time codes, tokens of the site, and passwords that the page shows. The original skips fewer of them.
- `dataHost` and the addresses of guide content must be `http` or `https`. Guide answers and content of more than 10 MB, and segment flags of more than 1 MB, are not used.
- The backdrop of a guide only takes the attributes that other parts of guides can have. The original also takes handlers such as `onclick`.
- Form fields whose names hide members of their form, such as `parentNode`, do not disturb autocapture or guides.
- Guides, segment flags and guide content are requested as JSON: `guide.json`, `segmentflag.json` and `.dom.json`. The original loads the same data as scripts with `.js` and `.dom.jsonp`. The comparison treats these names as equal. Check that your content host serves the JSON files with CORS headers.
- With `guideValidation`, the package checks only the file that it shows. The original also checks the script and HTML files of a guide, which never run here.
- Autocapture leaves out text in editable elements. The original sends it.
- `ExcludeKeys` and excluded parameters also cover names that are percent-encoded, such as `%65mail`. The original compares names as they are written. A list of allowed names still needs the exact spelling.
- The package looks for guides every 500 ms. The original can wait for a change of the page.
- `loadGuides()` requests nothing while a consent tier forbids guides, and rejects when consent ends. The original does not check the tier there.
- Calls held by `disableAutoInitialize` run before calls that the page makes right after `initialize`. The original runs them later.
- `observeShadowRoots` also finds roots that were made before their element was added to the page. As in the original, it needs `preferMutationObserver`.
- `step.targetElement` is looked up when it is read. The original sets it when it first checks the step.
- `step.guideElement` is an element, not a library wrapper. Some functions return `false` where the original returns `undefined`.
- Metadata marks in a place without a known text class make the original stop. This package skips that place and fills in the others. It does not search the filled-in values for more marks.
- With a `validateGuide` listener, the original never shows steps without a content address. This package validates and shows them.
- Chats receive their setup calls once. The original repeats them.
- Focus stays on an element when a guide shows or hides other parts. The original loses it.
- Unknown parts of a guide row are kept. The original drops them.
- Frames talk through `MessageChannel` or `BroadcastChannel`. The text messages for browsers without them are left out.
- `selfHosted` is never sent. The original sends it when it cannot find its own script tag.
- These details of guides in frames were not compared with the original: badges for guides of another frame, resource center offers from another frame, and locks on a guide that another frame updates.

The cases use an artificial service. Test your own guides, segments and reports in a Pendo account before production use.
