# @ownside/appcues

An experimental, independent implementation of the [Appcues](https://www.appcues.com/) web SDK. Bundle the ESM package with your application. It shows flows, checklists, surveys, launchpads and experiences, and reports what visitors do with them. It loads no remote code.

## Use the event handler

Import `appcues` from `ownside` and add `appcues(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. All five standard events keep their names. The handler forwards page views. For custom events, include `shareWith: ["appcues"]` in the declaration.

## Typed client

```ts
import { createAppcues } from "@ownside/appcues";

const appcues = createAppcues({
  accountId: "10001",
  consent: false,
});

// Name the visitor after consent. Earlier calls are dropped.
appcues.consent(true);
appcues.identify("user-1", { plan: "gold" });
appcues.group("team-7", { seats: 12 });
appcues.track("Report exported", { rows: 3 });
appcues.page();
await appcues.show("-Ndfg8Wn2");
```

The client has the methods of `window.Appcues`: `identify`, `group`, `anonymous`, `reset`, `page`, `track`, `show`, `clearShow`, `on`, `once`, `off`, `user`, `content`, `settings`, `loadLaunchpad`, `registerAction`, `registerTrait`, `experience` and the `init…` methods for integrations. It adds `consent()` and `dispose()`.

## Existing snippets

Remove Appcues' script tag and call the installer once. It runs the calls that the page queued in `window.Appcues`, and reads `window.AppcuesSettings`.

```ts
import { installAppcues } from "@ownside/appcues";

window.AppcuesSettings = { enableURLDetection: true };
const client = installAppcues({ accountId: "10001", bundle });
```

`bundle` is the account data that Appcues' loader script writes to `window.AppcuesBundleSettings`: the default style, no-code events, integrations and account flags. That loader is a script of your account, so this package does not fetch it. Copy the object into your application, or set the global yourself. Without it, content from the Appcues API still shows, but no-code events, integrations and the default style are missing.

| Option | Use |
| --- | --- |
| `accountId` | The number of your account. |
| `bundle` | The account data, usually `window.AppcuesBundleSettings`. |
| `clickstream` | `{ within: "main" }` records clicks and changed fields inside matching elements. |
| `consent` | `false` means not granted yet. Everything stays off until `consent(true)`, and nothing is deleted. |
| `onReady` | Runs when the client has started. |
| `region` | `us` or `eu`. |
| `settings` | The page options, usually `window.AppcuesSettings`. |

`settings` takes `customContainer`, `enableURLDetection`, `gaTracker`, `sessionDuration` and `userIdSignature`.

### Actions and traits of your own

```ts
appcues.registerAction("acme/open-chat", (config) => {
  openChat(config.topic);
});
```

Accounts can write scripts in Appcues, called snippets. This package does not load them. Move that code into your application and use `registerAction`, `registerTrait` or `on`.

## Features

- **Flows:** modals, slideouts, full-screen steps, tooltip tours, hotspots, forms, NPS surveys, redirects and steps that wait for a page.
- **Experiences:** the current builder's modals, tooltips, banners, embeds, pins, surveys and launchpads, with their traits, actions, themes and page changes.
- **Checklists:** the beacon, the list, item conditions, dependencies and dismissal.
- **Launchpads:** the bell of `loadLaunchpad`, and launchpads with flows, checklists and article search.
- **Targeting:** content for the visitor and page, `?appcue=` links, experiments and address changes.
- **Collection:** profiles, groups, sessions, events, no-code events and the clickstream.
- **Integrations:** the 20 event integrations of Appcues, from Amplitude to Woopra.

## Data and consent

- `consent` defaults to granted. While it is denied, nothing is stored or sent, and `identify`, `group`, `page`, `track` and `show` are dropped. That includes calls that a page queued in `window.Appcues`. Name the visitor in `onReady` or after `consent(true)`. Only listeners, your own actions and traits, and the bell of `loadLaunchpad` wait for consent, because they say nothing about the visitor.
- The option `consent: false` means that the visitor has not answered yet. It deletes nothing, so a returning visitor is still known after a grant. Call `consent(false)` when the visitor declines. Each such call deletes what Appcues has stored, also from earlier visits and also if consent was never granted on this page.
- `consent(false)` also removes content from the page, closes the connection and forgets the visitor and their group. After a new grant the page has to name them again.
- `reset()` is not a withdrawal. As in the original, it takes content off the page and forgets the visitor, but tracking goes on under a new anonymous ID. Use `consent(false)` to stop.
- `dispose()` also stops everything, but keeps the stored entries for the next page. A later `consent(false)` still deletes them.
- Activity goes to `api.appcues.net` over a WebSocket, or to `api.eu.appcues.net` with `region: "eu"`.
- Entries whose names start with `apc_` are in local or session storage. An experience that the visitor dismissed for the session adds `_experience_dismissed_<id>` to session storage.
- **The clickstream reads your page.** It is off unless you set `clickstream`, even if your account has it on, and never records outside the elements you choose. Texts that look like personal data are replaced, as in the original, but keep private areas outside the scope.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin SDK version 7.37.14. The browser tests intercept all traffic, use a synthetic account, and normalize IDs, times and device values.

Not included:

- **Account scripts:** snippets are code of your account. See the hooks above.
- **Tools for people who edit content:** the debugger, the banner of the test mode, and the builder with its preview modes. `debug()` and `loadOpenBuilder()` do nothing.
- **`widget-bundle.js`:** a separate script that the main script never loads. The bell of `loadLaunchpad` is included.

Known differences:

- Scripts inside account HTML are dropped.
- "Powered by Appcues" badges are never shown.
- Styles and icons are equivalents, not copies.
- The original does nothing if the account ID is not a number. This package does not check it.
- The original always asks `api.appcues.net` for the list of flows in `loadLaunchpad`. This package uses the host of your region.
- The clickstream leaves out text that a visitor is writing in an editable element, and the value of buttons that hold a token of the site. The original sends both.
- Actions of an experience cannot read passwords, card numbers or tokens from a form. In the original the account can map any field.
- Forms with a field named `parentNode`, `matches` and the like are described like other forms. They stop the original.
- If the account removes queries from addresses, requests for the list of flows leave them out too.
- Content cannot use SVG animations that change the address of a link.
- The clickstream does not cover clicks inside iframes. The original's listeners do not either.
- When a checklist is dismissed, the original leaves an empty frame outside the screen and an `apc_cl:undefined` entry in storage. This package does not.
- The original ignores the `data-user-id` attribute of its script tag, because it reads the wrong tag. This package ignores it too.
- `sdk_metrics` messages have no timings for Appcues files, because none are loaded.

Limits of the reference cases:

- The harness does not load a second page with the SDK on it. For experiences that continue on another page, some cases record what the tab keeps when the visitor leaves, and others begin with that state on the next page.
- Dismissed checklists are compared by their events only.
- Hotspot tooltips are compared by their vertical position only. Their width changes between runs of the original.

These behaviors of the original are kept: an experience that is closed reports `experience_completed` before `step_completed`, a repeated step has no `experienceInstanceId`, and an experience with steps that were never visited does not complete by itself.
