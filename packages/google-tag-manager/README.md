# @ownside/google-tag-manager

An experimental, independent implementation of the web container of [Google Tag Manager](https://developers.google.com/tag-platform/tag-manager/web) (`gtm.js`). It runs the triggers, variables and tags of an exported container in the browser. Bundle the ESM package with your application. It loads no remote script and asks Google for no settings.

## Use the event handler

Import `googleTagManager` from `ownside` and add `googleTagManager(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. All five standard events keep their names. The handler forwards page views. For custom events, include `shareWith: ["google-tag-manager"]` in the declaration.

Pass the exported container as `container`. Ownside pushes `page_view` and named events into its data layer. Check which tags each trigger runs and avoid loading the same account twice.

## Typed client

Export your container under Admin > Export Container and import the JSON file:

```ts
import { createGoogleTagManager } from "@ownside/google-tag-manager";
import { createGtag } from "@ownside/gtag";

import container from "./GTM-ABC123.json";

const manager = createGoogleTagManager({
  consentDefaults: { ad_storage: "denied", analytics_storage: "denied" },
  container,
  google: createGtag({ region: "GB" }),
  region: "GB",
  tags: {
    "Support chat": ({ read, signal }) => {
      openChat({ plan: read("Account plan"), signal });
    },
  },
});
manager.push({ event: "signup", plan: "pro" });
manager.consentUpdate({ ad_storage: "granted", analytics_storage: "granted" });
await manager.flush();
```

The typed client keeps a data layer of its own. `get("path.to.value")` reads it and `gtag()` runs a Google command. `push` answers `false` when a tag has fired, like the original. `dispose()` removes every listener, observer and timer, and the nodes that Custom HTML tags added to the page.

| Option | Purpose |
| --- | --- |
| `container`, `id` | The export and the public ID. The ID defaults to the one in the export. |
| `consent` | Whether the container runs at all. Defaults to `true`. |
| `consentDefaults`, `updateEventName` | Consent Mode states before the visitor chooses, and the event that follows `consentUpdate()`. It defaults to `consent-update`. |
| `region` | Where the visitor is, such as `GB-ENG`, for regional consent defaults. The original learns it from Google's servers. |
| `google` | Runs Google's own tags. Pass `createGtag()` from `@ownside/gtag`. Without it these tags fail. |
| `tags`, `variables` | Hooks for parts that exist only as code, by their name in the container. |

## Existing snippets

Remove the script loader and keep the data layer. The installer works through the messages that wait in `dataLayer`, answers later ones and defines `google_tag_manager` and, if the page has none, `gtag`. Consent tools find the state of Consent Mode in `google_tag_data.ics`, as with the original.

```ts
import { installGoogleTagManager } from "@ownside/google-tag-manager";

const manager = installGoogleTagManager({ container, start: true });
manager.dispose();
```

Pass `dataLayer: "name"` for a queue with another name. `start` pushes the `gtm.js` event, which your snippet may already do. A page can have several containers. They number their events together and listen to the page once, so a click adds one message that all of them read. A second call for the same container returns the current handle. Containers can share one Google client. It gets each command of the queue once, and stops when the last of them stops. If this package created `window.gtag`, the last Ownside tag on the same queue removes it on `dispose()`, so the function keeps working for a second container or `@ownside/gtag` that is still installed. A `gtag` function of the page itself stays. The original has no way to stop and never removes the function.

## Tags and variables written as code

An export contains JavaScript as text. This package never evaluates it. Give the work to a hook with the same name:

- Custom HTML tags with a script of any type, an `on…` attribute, `srcdoc`, a `javascript:` address or a `data:` address that opens a document
- Custom templates and templates of other vendors (`cvt_…`)
- Custom JavaScript variables
- Universal Analytics tags and settings, which Google has shut down

A tag hook receives the filled-in `settings`, the `event`, a `read` function for variables and an `AbortSignal`. The tag fails when the hook throws, rejects or gives `false`. A variable hook gives the value. `manager.unsupported` names every tag and variable that still needs a hook or a Google client.

Custom HTML without code works by itself. The browser parses the markup of a tag once, in a document that loads and runs nothing. The package checks the resulting nodes, including SVG, MathML and nested templates, and puts copies of those same nodes on the page. Variables are inserted as text and cannot add markup. An attribute that a variable turns into code is left out. A document in an `<iframe>` runs in its own context, as with the original, so this check does not cover the address it loads.

## Data and consent

There are two controls:

- `consent: false` stops the whole container. No trigger listens, no tag runs and messages wait in the queue. `consent(true)` starts it and `consent(false)` stops it again.
- Consent Mode (`consentDefaults`, `consentUpdate()` or `gtag("consent", …)`) works as in the original. A tag with additional consent checks is skipped while one of its signals is denied. It does not run later by itself, so fire it on the event that follows the consent update. Google's tags decide for themselves, and may send hits without cookies while storage is denied.

The container itself sends nothing and sets no cookies. Its tags do. A page can limit them with `gtm.allowlist` and `gtm.blocklist`. The container reads both lists again for every event, and knows the classes of Google's list, such as `nonGoogleScripts`. Custom templates also stop when a class that they could replace is blocked, unless the allowlist names `sandboxedScripts`. A user-provided data variable in automatic mode reads contact details from the page. It does so only if the container has one, and only through the Google client. Its settings can leave out parts of the page. Click, form and error triggers put addresses, element text and messages of the page into the data layer, where tags can read them.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin four containers from Google's own websites (SHA-256 of the main one: `f4a8ad176020c1a0e261f08181fc63cea9e2060560d6b5bf5f3cb60bc6da130d`). Each has other parts of the runtime. The rules in the cases are synthetic. The harness compiles them into the form that Google's script reads and gives the same rules to this package as an export. The 99 cases cover the data layer, two containers on one page, every web trigger type, built-in and user-defined variables, firing options, sequences, priorities, consent checks, restrictions, the Consent Mode record, and the Google, Analytics, Ads, Floodlight, Conversion Linker and User-Provided Data Event tags. All traffic is intercepted.

Known differences:

- **Google's servers** turn a container into its published script. We could not observe that step, so the way this package reads an export follows Google's documentation and exported files.
- **Not compared with the original**: Custom Image tags, the element visibility variable, the older Analytics configuration tag (`gaawc`) and escaping of variables inside URL queries. The pinned containers do not include these parts, or the test page has to supply them. Unit tests cover all of them except for the escaping.
- **User-provided data**: the variable (`awec`) works in all three modes, and the User-Provided Data Event tag (`awud`) sends the same hits as the original. The account must take part, so give its destination `userData: {}` in `createGtag()`. Automatic mode reads phone numbers and addresses whenever the container asks for them. Google does so only for containers in a gradual rollout, and the cases turn that on.
- **Zones** are not supported. A zone loads other containers, and Google's servers write its rules. Install those containers separately.
- **Preview mode and environments** are not supported. Google keeps unpublished versions on its servers and shows them with a remote debugger. Export the version you want to test and pass it as `container`. The Debug Mode variable is always `false`.
- **`gtag("config", …)`** goes to the Google client and does not fire triggers.
- **Custom HTML with code**: the original runs it. This package does nothing without your hook, also for scripts that only hold JSON.
- **Consent and setup tags**: the original runs the setup tags of a tag first and then checks the tag's additional consent. This package checks it before each setup tag as well, so setup tags do not run for a tag that is denied. A tag limited to once per page can still run after a later grant. From its code, the original counts the refused attempt. Markup that waits for the page body is checked again before it is added.
- **Tag failures**: a Custom HTML tag succeeds once its markup is on the page, and fails if the container stops first. a Custom Image tag counts as successful once it is requested. It fails if its address does not use HTTP or HTTPS.
- **Links that wait for tags**: a link with `referrerpolicy` is followed with a repeated click, as one with `rel="noreferrer"` is, so that the browser applies the policy. Click handlers of the page run a second time for it. This was not compared with the original.
