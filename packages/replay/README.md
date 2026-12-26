# @ownside/replay

Shared session recording primitives for Ownside packages. The recorder observes the page and emits events in the public [rrweb v2 format](https://github.com/rrweb-io/rrweb/blob/main/docs/recipes/dive-into-event.md). It is an independent implementation with no runtime dependencies beyond `@ownside/core`. It never sends anything. Each provider package owns consent, batching and delivery.

```ts
import { record } from "@ownside/replay/record";

const recording = record({
  emit(event, isCheckout) {
    buffer.push(event);
  },
  maskAllInputs: true,
  blockSelector: "[data-private]",
});
recording.custom("plan", { name: "pro" });
recording.stop();
```

## Modules

| Import | Exports |
| --- | --- |
| `@ownside/replay/record` | `record(options)`, `RecordOptions`, `Recording`, `RecorderPlugin`, `SamplingOptions` |
| `@ownside/replay/protocol` | Event types and the `EventType`, `IncrementalSource`, `MouseInteraction`, `PointerKind`, `MediaAction` and `NodeKind` constants |
| `@ownside/replay/compress` | `gzip`, `gunzip`, `compress`, `decompress`, `gzipOrText`, `canCompress`, `toBase64`, `fromBase64` |
| `@ownside/replay/privacy` | `createPrivacy(options)`, the compiled blocking and masking checks |
| `@ownside/replay/snapshot` | `serializeTree`, `serializeNode` |
| `@ownside/replay/mirror` | `Mirror`, the map between live nodes and numeric IDs |
| `@ownside/replay/console-plugin` | `consolePlugin(options)`, which adds console output and uncaught errors to a recording |
| `@ownside/replay/network-plugin` | `networkPlugin(options)`, which adds fetch, XHR and resource timings. Headers and bodies need an explicit list. |
| `@ownside/replay/frames` | `sendToParent`, `receiveFrames` and `translateIds`, the message bridge to recorders in cross-origin frames. Pass `isBlocked` of the recording to `receiveFrames`, so that nothing from a blocked frame is recorded, and `origins` to accept only known senders. |
| `@ownside/replay/describe` | `describeValue`, which turns a logged value into bounded JSON text |
| `@ownside/replay/declarations` | `splitDeclarations`, `declarationEnd`, `closingAt` and `holdsData`, which read `style` attributes that contain embedded files |
| `@ownside/replay/stack` | `parseStack`, `formatFrame` |
| `@ownside/replay/patch` | `wrapMethod`, `observeSetter`, `throttle` |

A recording has these members.

| Member | Purpose |
| --- | --- |
| `custom(tag, payload)` | Emit a custom event. |
| `plugin(name, payload)` | Emit a plugin event. |
| `snapshot(isCheckout?)` | Emit a meta event and a full snapshot now. |
| `flush()` | Deliver pending DOM changes now, for example before unload. |
| `flushInputs()` | Deliver text that is still being typed, which `input: "last"` holds back. |
| `freeze()` | Hold DOM changes until the visitor next interacts. |
| `captureCanvas(canvas)` | Capture one canvas now. Needs `recordCanvas`. |
| `mirror` | Look up `mirror.id(node)` and `mirror.node(id)`. |
| `stop()` | Flush, then remove every listener, timer, observer and patched method. |

## Options

| Option | Default | Purpose |
| --- | --- | --- |
| `emit` | Required | Receives each event and whether it belongs to a checkout. |
| `blockClass`, `blockSelector`, `unblockSelector` | `rr-block` | Replace matching elements with an empty box of the same size. |
| `ignoreClass`, `ignoreSelector` | `rr-ignore` | Skip input events from matching controls. Their initial value is still in the snapshot. Mask it if it is private. |
| `maskTextClass`, `maskTextSelector`, `maskAllText`, `unmaskTextSelector` | `rr-mask` | Mask text. The nearest matching ancestor decides. |
| `keepMaskedSelector` | None | Mask matching elements and everything in them, also in frames. `unmaskTextSelector` has no effect there. |
| `maskAllInputs`, `maskInputOptions`, `maskInputSelector`, `unmaskInputSelector` | Passwords only | Mask control values. A password field stays masked after its type changes. `maskAllInputs` or `maskInputOptions: { hidden: true }` also masks `<input type="hidden">`. |
| `maskInputFn`, `maskTextFn`, `maskAttributeFn` | Asterisks | Replace values. `maskAttributeFn` receives every attribute, and as `value` also the text of a control after input masking. |
| `sampling` | 50 ms moves in 500 ms batches, 100 ms scroll, 500 ms media | Accepts `mousemove`, `mousemoveCallback`, `mouseInteraction`, `scroll`, `media`, `input: "last"` and `pointerEvents`, which takes presses from pointer events and keeps fractions of a pixel. |
| `checkoutEveryNth`, `checkoutEveryNms` | Off | Take periodic full snapshots. |
| `omitSelector` | None | Leave matching elements and their contents out. |
| `slimDOM` | `false` | Omit scripts, comments, favicons, head whitespace and descriptive metadata. |
| `inlineStylesheet`, `inlineImages` | `true`, `false` | Embed readable stylesheets and loaded images. |
| `recordCanvas`, `canvas`, `dataURLOptions` | `false` | Capture canvases as images. `canvas.fps` defaults to 4. `canvas.maxSize` shrinks large images. `canvas.manual` captures only through `captureCanvas()`. `canvas.regions` paints parts of a canvas black, in snapshots too, and records canvases at their size on the page. |
| `collectFonts` | `false` | Report fonts added with the CSS Font Loading API. |
| `recordFrames` | `true` | Follow same-origin iframes. |
| `recordAfter` | Immediate | Wait for `DOMContentLoaded` or `load`. |
| `changesFirst` | `true` | Deliver pending DOM changes ahead of every other event. `false` gives the event order of rrweb. |
| `layout` | None | `"rrweb"` puts the parsed rules of style elements in `_cssText`, leaves out `needBlock` and numbers nodes across all recordings of the page. `"rrweb-alpha"` numbers them the same way but keeps style rules and textarea text in text nodes, sends `style` changes as a property diff when that is shorter, and leaves canvas images out of snapshots. |
| `onMutation` | None | See each batch of DOM changes first. Return `false` to leave it out. |
| `userTriggeredOnInput` | `false` | Add `userTriggered` to input events. |
| `plugins` | None | `{ name, start(emit, view) }`. Return a disposer from `start`. |
| `onError` | Silent | Receives recorder failures. They never reach the page. |

An invalid selector throws when recording starts, because a rule that silently never matches would expose content.

Rules that apply to an iframe, or to anything around it, also apply to the same-origin document inside. The nearest matching ancestor still decides. The rules stop at the page that the recorder runs in. Rules apply to the page as it is now. Once an element is blocked, nothing more from its tree is recorded, including shadow roots and frames inside: no changes, constructed stylesheets, style rules, late stylesheets, canvas images or scroll positions. What was recorded before stays in the recording.

An iframe's `srcdoc` is never recorded as an attribute. Its document is recorded like any other frame, or not at all with `recordFrames: false`. The address of an iframe, embed or object loses a document that is written into it: `data:text/html,…` is recorded as `data:text/html`, and `javascript:…` as `javascript:`.

Blocking a cross-origin iframe, or anything around it, also drops the events of a recorder inside it. Masking does not reach into it: the recorder inside applies the rules of its own page.

## Differences from rrweb

- `maskAllInputs` also masks the value of hidden inputs, in snapshots, attribute changes and input events. rrweb records it in plain text, although it can hold a CSRF token or a customer ID.
- Addresses of frames never contain a document, and events from recorders in blocked frames are dropped. rrweb records both.
- Canvas changes are recorded as periodic images. Individual 2D and WebGL calls are not recorded.
- Cross-origin iframes are recorded as empty frames unless the page inside them runs a recorder and both sides use `@ownside/replay/frames`.
- `style` attribute changes contain the complete attribute rather than a property diff, except with `layout: "rrweb-alpha"`.
- An address in a style that contains an escape, such as `url(/a\)b.png)`, is resolved as a whole. rrweb ends it at the escaped bracket. Embedded `data:` files with escapes stay as written.
- Changes made through `adoptedStyleSheets.push()` are not observed. Assigning a new array is.
- `customElements.define` calls are not reported. Elements defined before serialization carry `isCustom`.
- There is no `packFn`. Provider packages compress their own batches.
