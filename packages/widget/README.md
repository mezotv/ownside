# @ownside/widget

Shared browser UI for the Ownside packages that show something on the page. It provides chat windows, modals, tooltips and banners. The caller owns the network protocol and the data. This package makes no requests of its own, except for images in content the caller chooses to show.

Import each module by its file name.

```ts
import { createChat } from "@ownside/widget/chat";

const chat = createChat({
  id: "support-chat",
  title: "Support",
  theme: { accent: "#1f5fff" },
  onSend(text) {
    chat.messages.upsert({
      id: crypto.randomUUID(),
      author: "visitor",
      content: { type: "text", value: text },
      status: "sending",
      time: Date.now(),
    });
  },
});
chat.setUnread(1);
chat.open();
chat.dispose();
```

| Module | Purpose |
| --- | --- |
| `chat` | A launcher, panel, message list, composer, conversation list and form in one controller |
| `host` | An isolated shadow root with the shared styles and theme |
| `launcher`, `panel`, `message-list`, `composer`, `conversation-list`, `form` | The parts of `chat`, for custom layouts |
| `modal`, `tooltip`, `banner` | Surfaces for product tours, popups and notices |
| `placement` | Position a box beside an anchor within the viewport |
| `focus` | Find focusable elements, trap Tab and restore focus |
| `rich-text`, `tokens`, `urls` | Safe rendering of text, Markdown, HTML and links |
| `markup` | Keep the classes, IDs, styles and forms of HTML the account wrote, without its code |
| `theme` | Validate colors and choose readable text |
| `dom`, `scope` | Build elements, and collect listeners and timers for removal |

## Message content

A message can carry more than text:

- `avatar` shows the author's picture. `chat.setAvatars()` shows the team in the heading, and `avatar` on a conversation shows a picture in the list. A hidden list requests no pictures, and a picture that is drawn again is not requested again.
- `cards` show a picture, title, description and buttons. `actions` can be marked `selected`, which screen readers announce as pressed.
- `field` asks for one value and reports it through `onField`. Set `error` to explain a rejected value. When the message is drawn again, the field keeps the visitor's text and focus, unless `value` changes. With `length`, the value is submitted once it is long enough.
- `files` can be `audio`, which adds a player, or have a `preview` picture.

`composer.addTool()` adds a button beside the text field, and `composer.insert()` puts text at the caret. `composer.setAttachVisible()` hides the attachment button. `chat.showSheet()` replaces the messages with your own content until `showMessages()`.

## Isolation

Each host is one element with an open shadow root. Page CSS cannot restyle its contents, and widget CSS cannot affect the page. Styles use constructed style sheets, so a policy that forbids inline styles needs no nonce. An open root lets page scripts read the content. It is not a security boundary.

## Untrusted content

Text always becomes text nodes. `sanitizeHtml` parses HTML in an inert document and copies only known elements into a new tree. It drops every attribute except a checked link address, image address and image description. It removes scripts, styles, forms, SVG and embedded frames. Images from HTML are off unless the caller passes `images: true`. Links accept HTTP, HTTPS, mail and telephone addresses. Media accepts HTTPS and local blob addresses.

`accountMarkup` is for HTML that the site's own team wrote in a vendor dashboard and that belongs in the page itself. It keeps classes, IDs, inline styles, style elements and forms. It removes scripts, embedded documents, event handler attributes and addresses that run code. Use `sanitizeHtml` for content from visitors or other people.

The `styles` option on a host is for CSS shipped with the calling package. Never pass CSS from a remote service.

## Accessibility

- The chat panel is a labelled dialog that leaves the page usable. Escape closes it and returns focus to the launcher.
- A visitor action moves focus into the panel. A scripted `open()` leaves focus where it is unless you pass `true`.
- New messages are announced through a polite log. The launcher includes its visible text and the unread count in its name.
- Modals use the native `dialog` element, so the page behind them is inert. Focus returns to the previous element on close.
- Launcher and message text switches between black and white for the higher contrast on the accent color.
- Entrance animation is off when the visitor asks for reduced motion.

## Teardown

Every surface returns `dispose()`. It removes its nodes, listeners, observers and timers. A dismissed surface calls `onDismiss`. A disposed surface does not. A tooltip removes itself and calls `onAnchorLost` when its anchor leaves the page.
