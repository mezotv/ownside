# @ownside/intercom

An experimental, independent implementation of the [Intercom Messenger](https://developers.intercom.com/installing-intercom/web/installation). Bundle the ESM package with your application. It loads no Intercom scripts. Workspace settings, messages and pictures are fetched as data.

## Use the event handler

Import `intercom` from `ownside` and add `intercom(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. All five standard events keep their names. For custom events, include `shareWith: ["intercom"]` in the declaration.

## Typed client

Create the client in a browser after the visitor agrees.

```ts
import { createIntercom } from "@ownside/intercom";

const messenger = createIntercom({ appId: "abc12345" });
messenger.identify({
  email: "ada@example.com",
  userId: "user-42",
  userHash: "hash-from-your-server",
});
messenger.track("order-placed", { total: 42 });
messenger.on("unread", (count) => console.log(count));
messenger.show();
```

The client also has `hide()`, `openConversation()`, `send()`, `update()` and `shutdown()`. `command` has the full `Intercom()` interface. `flush()` resolves once pending work is sent. `dispose()` closes the connection and removes the messenger, its listeners and its timers.

Compute `userHash` or `jwt` on your server. Never put the identity secret in the page.

## Existing snippets

Keep `window.intercomSettings` and the `Intercom` queue stub, and remove the remote script loader. The installer reads the settings, runs the queue and replaces `Intercom`. The app ID can come from `appId`, `intercomSettings.app_id` or a queued `boot`.

```ts
import { installIntercom } from "@ownside/intercom";

const intercom = installIntercom({ region: "eu" });
Intercom("update", { plan: "pro" });
Intercom("showArticle", 123456);
intercom.consent(false);
intercom.dispose();
```

A second call returns the current installation. Options win over the globals.

| Option | Purpose |
| --- | --- |
| `appId`, `settings` | Workspace, and the same values as `window.intercomSettings` |
| `region`, `apiBase` | Workspace region (`us`, `eu` or `au`) or an explicit API address |
| `launcher` | Set false to draw no launcher |
| `labels` | Your own interface texts |
| `onLink` | Handle links that the messenger would open |

## Data and consent

- Consent defaults to granted. Pass `consent: false` to send and store nothing until `consent(true)`. Commands wait until then. Starting this way deletes nothing. Calling `consent(false)` closes the connection, removes the messenger and deletes the visitor, session and device cookies on every domain of the page, and every `intercom.` key in local and session storage. It does so after `shutdown` too. It also closes the window of a screen recording.
- After a new grant, the messenger starts with the last settings from the options, `boot` and `update`, including the visitor's identity. If the page called `shutdown`, or `boot` with `disabled: true`, it stays off until the next `boot`.
- Metrics, tour progress, link clicks and the sign-out of `shutdown` use requests that outlive the page. When consent ends, those on the way are cancelled and no new ones start. A link click that was already counted still arrives.
- Consent belongs to one tab. The site must call `consent(false)` in every open tab. A tab that did not get the call goes on, and can store data again.
- The messenger contacts Intercom on page load, even if the visitor never opens it. It reports the page address, title and referrer, the visitor's identity and custom attributes, and usage metrics.
- `intercom-id-<app>` holds the visitor for about nine months. `intercom-session-<app>` holds the session for a week. `intercom-device-id-<app>` identifies the browser. The workspace can choose other lifetimes and the cookie domain.
- Browser storage also records whether to reopen the messenger, the window size, which messages made a sound, which tooltips were seen, and which tours and nudges were tried in this session. With the Salesforce handoff it holds that chat's access token, as in the original.
- Realtime messages arrive over a WebSocket connection to Intercom, or to Ably when the workspace uses it.

## Layouts

The page or the workspace chooses the form of the messenger, with the same settings as the original (`messenger_layout`, `container_selector`, `entry_selector`):

- `widget`: launcher, window and tabs for home, messages, help, news, tasks and tickets.
- `side_panel`: a resizable panel beside the page.
- `spotlight`: a small message field at the bottom of the page that grows into a conversation.
- `embedded` and `full_page`: the messenger fills an element of the page. An element that appears later is picked up at the next `update`.
- An entry field in the page that opens the messenger with the visitor's text.

## Optional features

- `enrichmentCookies` sends the `_mkto_trk` and `hubspotutk` cookies to a workspace that has the Marketo or HubSpot integration. The original does this without asking. Here it is off by default.
- `articleFrame` shows help center articles in a sandboxed frame from `intercom-sheets.com`. That page runs Intercom's code on its own origin, so it is off by default. Without it, the messenger shows the article's description and a link. A page that a workspace app opens always comes in a sandboxed frame from the app's own address. With this option, Intercom's frame goes around it, as in the original.
- `sessionRecorder` lets a support link with `intercom_session_recording` in its address offer to record the screen. It is off by default. After the visitor agrees, Intercom's own page opens in a new window and records there. It is a screen recording, not a copy of the DOM, so this package does not use `@ownside/replay`. It receives up to 1,000 of the messenger's own requests and realtime messages, and page errors.
- `pageData: { root: "main" }` allows a workspace that asks for page data to receive it for Fin. The messenger then sends the page address and title, and up to 5,000 bytes of the visible text of the first element that matches `root`, with each message. The original sends the text of the whole body without asking. Here it is off by default, because the text can contain personal data.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin build `d7de753e0ef660556762f92665800f49a8934364`, served in December 2026. The 157 browser cases intercept all traffic and use a synthetic workspace. They cover:

- commands, identity, sessions shared between tabs, and consent from the server
- conversations in all five layouts, uploads, voice notes, search, media, ratings and quick replies
- Fin answers: streaming, thinking states, plans, sources, forms, handover, topic and typed suggestions, and voice calls
- cards and sheets of workspace apps, tickets, meetings, the Shopify carousel, product view and cart
- help, news, checklists, surveys, tours, tooltips, banners, posts and triggers
- Salesforce handoff, Google Analytics events, the session recorder and both realtime services

Every server reply in them is inferred from the code that reads it. No live workspace was tested.

### Differences in the interface

- The messenger is an independent interface. Its wording, layout, sounds and icons are our own, in English unless you pass `labels`.
- Tooltips and tour steps use a simple placement next to their target. The original's automatic placement is more elaborate.
- The email question comes as a message before the message field opens. The original shows both fields together. We ask one question at a time, and the service receives the same answer.
- Links to sources have the title of the source instead of a hover card.
- In an answer that mixes text and products, the text comes first. Products are one block of cards here, not parts of the text.
- A phone field takes the full number with `+` and country code instead of a country picker. The list of countries and dial codes would add size for one field.
- Ticket status lines show no time, only the status and its description. This is a choice of our layout. The conversation menu is always there, also when the service does not ask for it.
- A Fin form stays on screen when the service refuses it without a new form. The original falls back to plain text.
- The messenger reconnects by itself, without the original's "can't load new messages" banner.
- Voice calls start only from the widget and the side panel. The embedded message field and the recorder's questions are our own designs.

### Differences in behavior

- Actions that the server addresses to a page function, such as `window[functionName]`, are account-side code. They are not run. `intercom:navigateToUrl` works.
- Workspace plugins are account-side code and are never loaded.
- `private:*` commands and demo mode belong to Intercom's own editor and do nothing.
- A visitor whose cookie disappears always gets a new session. The original does this only when a rollout switch is on.
- These rollout switches have no effect, because they change parts of Intercom's interface that this one does not have: `fin_success_agent` (layout of a new conversation) and `messenger_rich_text_code` (code buttons in the formatting toolbar; our message field has plain text). The messenger always behaves as if `composer_prefill_once` is on. A tour step that asks for text goes on when the visitor types, without a Next button.
- Sampled `hc_metrics` and `op_metrics` are not sent. Intercom uses them to watch its own script, and no feature reads them. The metric for a closed app sheet is not sent either, which only affects Intercom's usage statistics.
- With `articleFrame`, the original loads the article page a second time while the visitor leaves it. This package loads it once.
- The state that reopens the messenger is stored in our own shape, so it does not carry over from the original script.
- `/new_conversation_content` was not recorded with content. When Fin suggestions are dismissed or the window is widened over an article or news item, the metrics follow the original's code but were not recorded.
- App sheets receive signed details of the visitor, so they open at `https:` addresses only. Files are sent to `https:` addresses only as well.
- A screen recording that a visitor shares with support includes the messenger's requests. Tokens, signatures and other proofs of identity in them are replaced by `redacted`. The original passes them on.
- Secrets in page addresses are also masked when the name of the parameter is percent-encoded, such as `%74oken`. The original compares names as they are written.
- Page text for the bot leaves out what the visitor writes in editable parts of the page.
- Answers over 10 MB count as failed.
- Consent, `flush` and `dispose` are additions.
