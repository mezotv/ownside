# @ownside/ada

An experimental, independent implementation of the [Ada chat embed](https://docs.ada.cx/generative/chat). Bundle the ESM package with your application. It loads no Ada code. Account settings, languages and messages are fetched as data.

**Read this first.** Ada's chat runs in a frame on `messaging-assets.ada.support`, so its requests come from that origin. This package runs in your page. In a live preflight with a placeholder handle, the conversation service allowed requests only from Ada's own origin, not from a shop. A browser then blocks the chat on your site, so **without an `endpoint` the chat cannot start there**. No live account was tested. Try the package with your own account before you rely on it.

The `endpoint` is a proxy on your own domain:

- It forwards every path and query below it to `https://<handle>.ada.support/api/`, with the methods `GET`, `POST`, `PATCH` and `DELETE`. End the address with `/api/` if your proxy keeps that part of the path. The package adds nothing to it.
- It passes on the body, `Content-Type` and the headers of the chat, such as `Chatter-Token`, `Session-Auth`, `Session-Auth-Refresh`, `X-Client-GMT-Offset`, `X-Turnstile-Token` and those that start with `X-Ada-`. File uploads need a body of several megabytes.
- It passes back the status, the body and `Retry-After`. Ada also sets a session cookie, which works without changes only if the proxy rewrites its domain.
- Account settings, `client-config/`, languages and the realtime connection still go to Ada directly. The first three answered every origin. Whether the realtime server accepts a shop as origin was not tested, because that takes the token of a real conversation.

## Use the event handler

Import `ada` from `ownside` and add `ada(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. The handler manages startup, withdrawal and disposal. It skips named events and page views.

## Typed client

Create the client in a browser after the visitor agrees.

```ts
import { createAda } from "@ownside/ada";

const chat = createAda({
  handle: "shop",
  endpoint: "https://www.example.com/ada/",
  enableProgrammaticControl: true,
  metaFields: { plan: "pro" },
});
await chat.ready;
await chat.embed.subscribeEvent("ada:message:received", console.log);
await chat.embed.open();
```

`embed` has the full `window.adaEmbed` interface. Messages are sent from code, read or published as `ada:message:*` events only with `enableProgrammaticControl`. `consent()` changes the visitor's choice, `flush()` waits for messages that are on their way, and `dispose()` closes the connection, ends a call, and removes the chat with its listeners and timers.

## Existing snippets

Keep `window.adaSettings` and the queue stub, and remove the remote script. The installer reads the settings, replaces `window.adaEmbed` and runs the queued calls. It starts the chat if the settings name an account and `lazy` is off.

```ts
import { installAda } from "@ownside/ada";

window.adaSettings = { handle: "shop", language: "en" };
const ada = installAda();
await ada.embed.setMetaFields({ plan: "pro" });
ada.consent(false);
ada.dispose();
```

A second call returns the current installation. Options win over `window.adaSettings`, and settings passed to `start()` win over both.

| Option | Purpose |
| --- | --- |
| `handle`, `cluster`, `domain` | The account and its region |
| `endpoint` | Address that receives the conversation requests instead of Ada's |
| `language`, `locale`, `greeting`, `skipGreeting` | Language, format of dates, and the first answer or none |
| `metaFields`, `sensitiveMetaFields`, `identityToken` | What the bot knows about the visitor |
| `branding`, `theme`, `align`, `hideMask`, `parentElement` | Look and place. `parentElement` shows the chat inline. |
| `headless`, `enableProgrammaticControl` | Use your own interface, and send messages from code |
| `privateMode`, `crossWindowPersistence` | How long a conversation stays |
| `lazy`, `rolloutOverride`, `testMode` | When and for whom the chat starts |
| `eventCallbacks`, `analyticsCallback`, `toggleCallback`, `chatterTokenCallback`, `conversationEndCallback` | Hear about events |

## Data and consent

- Consent defaults to granted. Pass `consent: false` while the visitor has not decided. The chat then sends, stores and deletes nothing until `consent(true)`, and a conversation from an earlier visit goes on after that.
- `consent(false)` is a refusal. It deletes what the chat stored on your origin, also when consent was never granted on this page. This includes entries of earlier visits and of Ada's own script. Cookies and data on Ada's origin, and `HttpOnly` cookies that your proxy passes on, stay.
- A refusal also ends the chat in the other open tabs of your origin. They hear about it through the entry `ada:consent` in local storage, which is removed at once. If the browser blocks local storage, call `consent(false)` in each tab. Do the same on a page that comes back from the back/forward cache, because it may have missed the refusal. A grant is not passed on, so each tab needs its own `consent(true)`.
- Withdrawal closes the connection, ends a call and removes the chat. The chat starts again when consent returns. Withdrawal sends nothing, so Ada only sees that the connection closed. Calls that still wait, including `start()` and `ready`, are rejected with the code `start_interrupted`. This is the same when consent was never granted. After a refusal, the chat calls no listener, callback, `verify` or `zdChatterAuthCallback` of your page.
- After a refusal and a new grant, the chat starts with the options from the start. An `identityToken` works once, so the visitor is anonymous until you pass a new one with `reset({ identityToken })`. Fields from `setMetaFields` and `setSensitiveMetaFields`, and the language from `setLanguage`, are gone too. Set them again.
- `stop()` and `dispose()` end the chat in the same quiet way but keep the stored conversation.
- The account settings are read when the chat starts, even if the visitor never opens it. The conversation reports the page address, the browser and device, the language and your meta fields.
- Ada keeps its state on its own origin. This package keeps it on yours, so other scripts in the page can read it. `ada:<handle>:session` holds the session with its tokens, and `ada:<handle>:read` the last message that was read. Both live in local storage, in session storage without `crossWindowPersistence`, or nowhere with `privateMode`.
- Campaigns that were seen are kept in `ada_proactive_ranked_seen_<handle>`, `ada_proactive_seen_<handle>` and `ada_proactive_seen_user_<handle>`. `ada-functional-storage` and `ada-rollout-<handle>` keep the visitor's share of a rollout. Two `ada_embed_cross_window_…` entries in session storage reopen a chat with an agent on the next page. These names are Ada's own.
- Pictures, videos and account widgets load from the addresses in the conversation. Widgets and articles open in a sandboxed frame, and only from `https:` addresses.
- The microphone is requested only after the visitor starts a call and agrees.

## Optional features

```ts
const chat = createAda({
  handle: "shop",
  translations: { nl: { SEND: "Versturen" } },
  verify: () => solveMyCheck(),
  zendeskChat: window.zChat,
});
```

- `verify` returns a token for accounts that ask for a human check. Ada loads Cloudflare Turnstile for this. The package loads no script, so without `verify` such an account may refuse messages.
- `zendeskChat` takes Zendesk's chat SDK, for accounts that hand over to Zendesk Chat. Other handoffs need nothing. The SDK and its connection belong to your page, so close them yourself when consent is withdrawn.
- `translations` adds or replaces interface texts by language code. Other languages come from Ada as data.
- `account` takes the account settings from you instead of asking Ada.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin messaging build `72b3fed7a3d01b7ed0c73b1838b3bf3fcb5d8f71`, served in December 2026. The 165 browser cases intercept all traffic and use a synthetic account. They cover the embed interface, launcher, messages, answers, forms, files, surveys, campaigns, handoff, voice calls, phones, meta fields, languages, events and settings, and compare requests, visible state and an accessibility outline. Every server reply in them is inferred from the code that reads it.

The cases include a message typed during a call, the renewal of a call's token, the survey after a chat with an agent, and an emulated iPhone. Calls use a synthetic service and a silent microphone, and their sound is left out of the comparison. Spoken replies and the layout were compared separately in a browser. Opus sound was not compared: whether a browser offers the codec depends on the device, so the cases remove it and both sides send plain samples.

Both sides show the wording of this package in the cases, so the longer texts differ from Ada's. Your account can change each of them in Ada, or you can with `translations`.

Code blocks and Mermaid sources show as plain text, as they do in Ada's chat.

A start that fails for a passing reason, such as a server that is briefly busy, is repeated once, as in Ada's chat.

Not included:

- `appUrl` replaces the chat with an application of the account. That is remote code of your own, so it is never loaded. The package warns, publishes `ada.customApp.fallback` and shows the built-in chat. Use `headless` for your own interface.
- Error reports, usage metrics and feature flags are internal to Ada. Features behind a flag keep the value that Ada's code uses without an answer.
- Push notifications and voice rules for native apps need an app around the chat.

Known differences:

- There is no chat frame, so `frame.load.timeout` cannot happen. The timeout for a slow start is published.
- Requests that go out together can arrive in another order, and headers and storage differ because there are no frames.
- `submitInteraction` always fails with "Interactions are not enabled". Ada keeps it behind a switch of its own that is off by default.
- `ada.activation.progress`, `ada.branding.dropped` and `ada.branding.headerTextColorWithheld` are internal to Ada and are not published. Invalid branding is reported in the console.
- Icons, sounds and call animations are our own, and some texts during a call differ.
- HLS and DASH videos play where the browser supports them. Otherwise a link opens the video. Mux addresses are not resolved. Ada bundles a player for each of these formats. This package leaves them out, because they would add a lot of code to every page for a rare kind of message.
- Reading along during a call needs the CSS Custom Highlight API.
- Page rules of campaigns refuse the expressions that Ada refuses because they could block the page, and also three or more open repeats in a row, such as `a*a*a*`. As in Ada, an expression with many separate wildcards can still be slow on a long address.
- Patterns that hide sensitive text are used as they are, as in Ada, so a slow pattern of your account is slow here too. An invalid one is reported in the console.
- Device and browser names cover the common ones.
- Malformed messages from the call service are skipped instead of ending the call.
- Pictures open and download from `https:` and `blob:` addresses only. The realtime address that Ada names must start with `wss:`, because the connection carries the visitor's token. Otherwise the default address is used.
- A table with more than 100 columns stays text, and an answer over 10 MB counts as failed.
- `consent`, `flush`, `dispose`, `account`, `translations`, `verify` and `zendeskChat` are additions.
