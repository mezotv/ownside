# @ownside/front-chat

An experimental, independent implementation of the [Front Chat widget](https://dev.frontapp.com/docs/chat-sdk-reference). Bundle the ESM package with your application. It loads no Front scripts. The account's settings, messages, help articles and pictures are fetched as data.

## Use the event handler

Import `frontChat` from `ownside` and add `frontChat(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. The handler manages startup, withdrawal and disposal. It skips named events and page views.

## Typed client

Create the client in a browser after the visitor agrees.

```ts
import { createFrontChat } from "@ownside/front-chat";

const chat = createFrontChat({ chatId: "id-from-your-snippet" });
chat.identify({ email: "ada@example.test", name: "Ada" });
const stop = chat.onUnreadChange((change) => console.log(change));
await chat.flush();
chat.show();
console.log(chat.userId, chat.unreadCount);
```

The client also has `hide()`, `restart()`, `showHistory()`, `setPageInset()`, `shutdown({ clearSession })`, `onInboundMessage()`, `onVisibilityChange()` and `onFormSubmit()`. Each `on…` method returns a function that stops the listener. `command` has the full `FrontChat()` interface. `flush()` resolves once the widget has loaded and the waiting commands ran. `dispose()` closes the connection and removes the widget, its listeners and its timers.

To verify a visitor, pass `userId` and a `userHash` that your server computes. Never put the verification secret in the page.

## Existing snippets

Remove the remote script, and keep the `FrontChat` calls. The installer runs the commands in `window.__frontCmdQueue` in their order and defines `window.FrontChat`. A page that sets `window.FCSP` needs no `chatId`.

```ts
import { installFrontChat } from "@ownside/front-chat";

const front = installFrontChat();
FrontChat("init", { chatId: "id-from-your-snippet", useDefaultLauncher: true });
FrontChat("show");
front.consent(false);
front.dispose();
```

A second call returns the current installation. Pass `chatId` to `installFrontChat` to start without an `init` command.

| Option | Purpose |
| --- | --- |
| `chatId` | The ID in your Front Chat snippet |
| `consent` | Set false to wait until `consent(true)`. This deletes nothing |
| `storage` | Set false to keep nothing in the browser |
| `labels` | Replace single interface texts |
| `email`, `name`, `userId`, `userHash`, `contact`, `customFields` | Describe the visitor |
| `useDefaultLauncher`, `shouldShowWindowOnLaunch`, `shouldExpandOnShowWindow` | How the window opens |
| `shouldHideHeader`, `shouldHideCloseButton`, `shouldHideExpandButton` | Remove parts of the header |
| `notificationSound`, `welcomeMessageAppearance`, `color`, `colorScheme` | Override the account's settings |

`FrontChatInit` lists the other options of the original `init` command, which work as before. Two have no effect: `nonce` is not needed, because the styles are constructed style sheets, and `namespace` matters only in Front's staging builds. A later `init` builds the widget again with its options and drops the listeners of the earlier one, as the original does. Call it after a sign-in to change the visitor.

## Data and consent

- Consent defaults to granted. Pass `consent: false` to send and store nothing until `consent(true)`. Commands wait until then. Withdrawal closes the connection and removes the widget.
- `consent(false)` deletes what this and earlier visits stored for Front Chat on this origin: storage names that start with `createFrontChat:` and the older cookies. This also applies with `storage: false`, before any grant and after `dispose()`. A visitor who agrees later starts a new conversation. The option `consent: false` on page load only means that there is no answer yet. It deletes nothing, so call `consent(false)` when the visitor refuses. The call also works in a browser that blocks storage.
- The widget contacts Front on page load, even if the visitor never opens it. This registers a visitor and a conversation.
- Front receives the page address, the browser's language and user agent with messages, the visitor details that you pass, and a report of each command and of some clicks.
- Browser storage holds the visitor and conversation IDs, the state of the chatbot, and what the visitor read or dismissed. The names are those of the original, so a returning visitor keeps the conversation. Values in the older `fcuid`, `fccid` and `frontChatChannelToken` cookies are read too.
- Realtime messages arrive over a WebSocket connection to Ably, the service that Front uses.
- Help articles come from the account's knowledge base. They open in a sandboxed frame.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin version `9.74.25`, build `d1c72e54`, served in December 2026. The 84 browser cases were recorded from the original. They intercept all traffic and use a synthetic account. They cover commands and their errors, the launcher and window, conversations, delivery, attachments, custom forms, required details, email capture, the chatbot, proactive messages, the AI assistant with its tools and hand-over, the knowledge base, office hours, history, restarts, a second `init`, identity, phone keyboards, languages, the refreshed look, storage and refused visitors. Every server reply in them is inferred from the code that reads it. No live account was tested.

Not included, with the reason:

- Bugsnag error reports and Datadog session monitoring describe Front's own script to Front, so they are vendor-internal. The same holds for `createFrontChat:tabId` in session storage, which only labels those reports.
- Admin previews, the preview chatbot and debug commands work only inside Front's settings pages. `triggerMessage` is accepted and does nothing outside `frontapp.com`, as in the original.
- Scripts inside help articles are account-authored code. They do not run.
- Chatbot flows, office hours routing, AI answers and email delivery run on Front's servers. The widget draws their results.

Known differences:

- The interface is independent. It uses the Inter font only if your page provides it. The icons, the notification sound and the interface texts are our own. The Spanish and French texts and the 38 languages of the help center were written for this package. Use `labels` for other wording.
- The widget lives in a shadow root on the element `#front-chat-iframe`. The original used an iframe with that ID, so code that reads `contentDocument` finds nothing.
- The stored visitor state has no time for the dismissal of the privacy notice, only the dismissal. After `shutdown` with `clearSession`, nothing of it stays. The original keeps the time and number of visits, so it treats the next visitor as a returning one.
- Commands that the page calls before the widget is ready run once it is. The original drops them with an error. `unread_count` is 0 until then, where the original returns `undefined`.
- When a second `init` replaces a widget, its realtime connection closes. The original leaves it open.
- The flag `chat-widget-new-ably-connector` chooses between two transports for the same channel in the original. This package has one.
- Console messages start with `[Front]` instead of `[FrontChat]`, except for an unknown command.
- Help articles lose their scripts, frames, event handlers and unsafe links before they reach the sandboxed frame. The original puts the page into its frame as it is.
- Replies over 10 MB count as failed.
- `consent`, `storage`, `labels`, `flush` and `dispose` are additions. The original does not find `window.FCSP` when the page sets it outside the widget's frame. This package does.
