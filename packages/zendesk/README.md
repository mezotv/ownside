# @ownside/zendesk

An experimental, independent implementation of the [Zendesk messaging Web Widget](https://developer.zendesk.com/api-reference/widget-messaging/introduction/). Bundle the ESM package with your application. It loads no Zendesk scripts. The account's configuration, messages and pictures are fetched as data.

## Use the event handler

Import `zendesk` from `ownside` and add `zendesk(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. The handler manages startup, withdrawal and disposal. It skips named events and page views.

## Typed client

Create the client in a browser after the visitor agrees.

```ts
import { createZendesk } from "@ownside/zendesk";

const messenger = createZendesk({ key: "key-from-your-snippet" });
await messenger.login(async () => {
  const response = await fetch("/zendesk-token");
  return await response.text();
});
messenger.onUnread((count) => console.log(count));
messenger.on("messageReceived", (event) => console.log(event.payload));
const { id } = await messenger.newConversation({ displayName: "Order 7" });
await messenger.send(String(id), { text: "Where is my order?" });
messenger.open();
```

The client also has `close()`, `show()`, `hide()`, `logout()`, `set()`, `storage()` and `fetchConversations()`. `command` has the full `zE()` interface. `flush()` resolves once the messenger has started and its reports are sent. `dispose()` closes the connection and removes the messenger, its listeners and its timers.

Sign the login token on your server. Never put the signing key in the page.

## Existing snippets

Keep the `zE` queue stub, and remove the remote script. The installer reads the key from an element with the ID `ze-snippet`, or takes it as an option. It then runs the queue and replaces `zE` and `zEmbed`. `window.zEMessenger` works as before.

```ts
import { installZendesk } from "@ownside/zendesk";

const zendesk = installZendesk({ key: "key-from-your-snippet" });
zE("messenger:set", "locale", "en-GB");
zE("messenger", "open");
zendesk.consent(false);
zendesk.dispose();
```

A second call returns the current installation.

| Option | Purpose |
| --- | --- |
| `key` | The key in the address of the Zendesk snippet |
| `storage` | `all`, `functional` or `none`, as in `zE("messenger:set", "cookies", …)` |
| `configuration` | Use this configuration instead of fetching it |
| `labels` | Your own interface texts |
| `commerceSignals` | Set false to never report shopping behavior |
| `extensionTest` | Set true to let `?extensionTest=` in the page address choose the bot, to try one from the admin center |
| `captcha` | Return a token for an account that asks for a challenge |
| `dial` | Place voice calls with a calling library that you ship |
| `onLink` | Handle links that the messenger would open |

## Data and consent

- Consent defaults to granted. Pass `consent: false` to send and store nothing until `consent(true)`. Commands wait until then. Starting this way deletes nothing. Calling `consent(false)` closes the connection, removes the messenger and deletes what it stored, also on earlier visits. `storage("none")` deletes the same at once, also before consent.
- Promises of the typed client reject with an `AbortError` when consent ends or the client is disposed of before Zendesk answers. A call made without consent waits for the next grant.
- Consent belongs to one tab. The site must call `consent(false)` in every open tab. A tab that did not get the call goes on, and can store data again.
- The messenger contacts Zendesk on page load, even if the visitor never opens it. It reports the page address, title and referrer, the browser, and usage metrics.
- `storage: "functional"` keeps the conversation and sends no analytics. `storage: "none"` keeps only a random client ID, as in the original.
- Browser storage holds the visitor's ID and session token, a visit ID, and the campaigns that were shown. Accounts that forget conversations use session storage.
- Shops whose account enables commerce signals also report viewed products, cart contents, scrolling, searches without results and clicks on cart buttons.
- Realtime messages arrive over a WebSocket connection to Zendesk.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin version `8009868`, served in December 2026. The 48 browser cases intercept all traffic and use a synthetic account. They cover commands and their errors, identity, sign-in, storage levels, conversations, uploads, replies, forms, carousels, streamed answers, ticket forms, channel linking, campaigns, commerce signals, customization, embedded parts, recovery and the service's stop signal. Every server reply in them is inferred from the code that reads it. No live account was tested.

Known differences:

- The messenger is an independent interface. Its wording, layout and icons are our own, in English unless you pass `labels`.
- The notification sound is our own.
- Errors that callbacks receive have the same type, reason and text as in the original, because a page can depend on them. Console messages are our own.
- Challenges and voice calls need libraries that Zendesk downloads. This package never does. Pass `captcha` and `dial` to connect your own. Without them, a protected request fails and voice actions are not offered. Neither was tested with a real library. An account that asks for a challenge cannot start conversations until the site supplies `captcha`.
- Error reports to Sentry are not sent, because they describe Zendesk's own script.
- The debug panel for commerce signals is a tool for Zendesk's staff and is left out.
- The classic Web Widget and the older Zopim chat are separate products with separate scripts. This package covers messaging only. It warns in the console when a key has no messaging configuration.
- The original always reads `?extensionTest=` from the page address, so any link could choose the bot that answers. This package needs `extensionTest: true`.
- A call that the visitor gives up while it is prepared is not placed. Replies over 10 MB are ignored.
- Consent, `flush` and `dispose` are additions.
