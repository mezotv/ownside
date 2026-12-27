# @ownside/crisp

An experimental, independent implementation of the [Crisp website chat](https://docs.crisp.chat/guides/chatbox-sdks/web-sdk/). Bundle the ESM package with your application. It loads no Crisp code. Website settings, messages and pictures are fetched as data.

**Read this first.** Crisp's own script signs session, message and upload requests with a key that is embedded in its code. This package does not copy that key. Without the `platform` option, requests are sent unsigned. **If Crisp refuses unsigned requests, visitors see a chat that cannot deliver their messages.** No live account was tested, so it is not known whether it does. Send and receive a message with your own website before you release this.

## Use the event handler

Import `crisp` from `ownside` and add `crisp(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. All five standard events keep their names. For custom events, include `shareWith: ["crisp"]` in the declaration.

## Typed client

Create the client in a browser after the visitor agrees.

```ts
import { createCrisp } from "@ownside/crisp";

const chat = createCrisp({ websiteId: "11111111-2222-4333-8444-555555555555" });
chat.identify({ email: "ada@example.com", nickname: "Ada" });
chat.setData({ plan: "pro" });
chat.track("signup", { source: "pricing" });
chat.on("message:received", () => console.log("New message"));
chat.open();
```

The client also has `send()`, `segment()`, `show()`, `hide()`, `close()`, `reset()` and `off()`. `command` has the full `$crisp` interface. `flush()` resolves once the queued commands ran. `dispose()` closes the connection, ends a call, and removes the chat, its listeners and its timers.

## Existing snippets

Keep `window.$crisp` and `window.CRISP_WEBSITE_ID` and remove the remote script loader. The installer reads the `CRISP_*` globals, runs the queue and replaces `$crisp`.

```ts
import { installCrisp } from "@ownside/crisp";

const crisp = installCrisp({ safeMode: true });
$crisp.push(["set", "user:email", ["ada@example.com"]]);
$crisp.push(["do", "chat:open"]);
crisp.consent(false);
crisp.dispose();
```

It supports the `do`, `is`, `get`, `set`, `on`, `off`, `config` and `help` commands. A second call returns the current installation. Options win over the globals.

| Option | Purpose |
| --- | --- |
| `locale`, `labels` | Language of the visitor, and your own interface texts |
| `cookieDomain`, `cookieExpiry`, `crossOriginCookies` | Scope and lifetime of the session cookie |
| `tokenId`, `sessionMerge` | Keep one conversation for a signed-in visitor |
| `sessionId`, `sessionToken` | Resume a session that you stored |
| `linkedSessions` | Set true to let a `crisp_sid` parameter or a resume link of Crisp choose the session |
| `safeMode` | Ignore invalid commands instead of throwing |
| `lockMaximized`, `lockFullView`, `disableFullView`, `hideBranding` | Presentation |

## Data and consent

- Consent defaults to granted. Pass `consent: false` to send and store nothing until `consent(true)`. Calling `consent(false)` closes the connection, removes the chat, and deletes every `crisp-client/` cookie and storage key, so a later grant starts a new conversation. Starting with the option `consent: false` deletes nothing. Commands wait until consent returns.
- Consent belongs to one tab. The site must call `consent(false)` in every open tab. A tab that did not get the call goes on, and can store data again.
- The chat normally connects to `client.relay.crisp.chat` on the first page view, even if the visitor never opens it. It reports the page address without its `crisp_sid` parameter, the title, the referrer without its query, the browser languages, the time zone offset and the user agent.
- The `crisp-client/session/<website>` cookie and a local storage copy hold the session and its token for six months, or for `cookieExpiry` seconds. The `crisp-client/socket/<website>` cookie records whether this visitor needs the live connection, for up to two days.
- Local storage also holds recent help searches, trigger history, upload tickets and co-browsing consent. Session storage holds the state of a running co-browsing session. Messages and drafts are stored by Crisp, not in the browser.
- Links that resume a session, such as those in Crisp's emails, start a normal session unless you set `linkedSessions: true`. Anyone can write such a link, and it moves the visitor into the conversation that it names.
- Pictures load through `image.crisp.chat`, so visitors do not contact the hosts of remote pictures.
- Microphone and camera are requested only after the visitor accepts a call.

## Optional features

```ts
const chat = createCrisp({
  websiteId: "11111111-2222-4333-8444-555555555555",
  iceServers: [
    { urls: "turn:turn.example.com", username: "u", credential: "c" },
  ],
});
```

- `iceServers` are the STUN and TURN servers for calls. The default is Crisp's two public STUN servers. Crisp's TURN credentials are not copied, so calls between networks that need a relay fail without your own server.
- Co-browsing lets an operator see the page. It starts only after the visitor accepts a request, unless you turned on the setting in Crisp that ignores privacy choices. The recorder, `@ownside/replay`, is loaded at that moment. It masks all form values, and text inside elements with the `data-browsing-ignore` attribute. Other page text is visible to the operator. An accepted request is remembered in local storage and later ones start without asking, as in the original.
- `recorder: false` declines every co-browsing request. An object with a `record(emit)` function that returns a stop function replaces the recorder.
- `platform` takes the name and signature key of a client build that you are entitled to use.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin crisp-client 4.21.0, revision `5dcfce9`, served on 22 December 2026. The 53 browser cases intercept all traffic and use a synthetic website. They cover commands, sessions, messages, prompts, files, calls, co-browsing requests, articles, triggers and page rules. Every server reply in them is inferred from the code that reads it.

Known differences:

- Requests are unsigned without `platform`, as described above. The cases use a synthetic key in both implementations.
- The chat is an independent interface. Its wording, layout, colors, sounds and waiting game are our own. The interface is in English unless you pass `labels`.
- Dashboard choices for the background tile, layout theme and welcome wording are read but do not change the appearance. They select pictures, layouts and texts of Crisp's own interface, which are not copied. Use `labels` for your own welcome text. The `flash` presentation uses the normal panel at the chosen position.
- The emoji picker offers a short list without search, because the full list with its search words is large. Visitors can type any emoji with their keyboard.
- Proof of work runs in short slices on the page instead of in a worker.
- GIF search, call audio and video, and co-browsing after acceptance are implemented but were not compared with the original. The browser test runs co-browsing against a synthetic service.
- Errors that commands throw have the same text as in the original, because a page can depend on it.
- Every message gets its own number. The original can give messages that are sent in the same millisecond the same number, and then loses one of them.
- Crawlers, headless Chrome and windows narrower than 280 pixels get no chat, as in the original.
- Plugins are account-side code. Plugin events are sent, but the code of a plugin is never loaded.
- The original always follows a `crisp_sid` parameter and the referrer of a resume link. This package needs `linkedSessions: true`, and the ID must have the form of a session ID.
- Every `crisp_sid` parameter is removed from the reported page address, also when its name is percent-encoded. The original removes the last one and compares the name as it is written.
- Files are sent to `https:` addresses only, and a settings reply over 5 MB is ignored.
- A picture on a host that only starts with `image.crisp.chat` goes through the image service like any other remote picture. The original loads it directly.
- Consent, `flush` and `dispose` are additions.
