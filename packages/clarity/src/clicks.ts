import { memberOf } from "@ownside/core/forms";

import { Kind } from "./codes.js";
import { listen } from "./context.js";
import type { Context } from "./context.js";
import { cleanUrl, mask } from "./masking.js";
import { isElement, isLink } from "./nodes.js";
import { classOf, documentOffset, idOf, pagePoint } from "./targets.js";
import type { Targets } from "./targets.js";

interface Box {
  h: number;
  w: number;
  x: number;
  y: number;
}
interface Mark {
  context: number;
  hash: string;
  kind: number;
  reaction: 0 | 1;
  time: number;
  x: number;
  y: number;
}

const reactive = new Set([
  "input",
  "textarea",
  "radio",
  "button",
  "canvas",
  "select",
]);
const contexts = new Map([
  ["_blank", 1],
  ["_parent", 2],
  ["_top", 3],
]);
const textLimit = 25;
const scale = 32_767;
const recent = 2000;

const boxOf = (element: Element): Box | undefined => {
  const box = memberOf(element, "getBoundingClientRect").call(element);
  if (!(box.width > 0 && box.height > 0)) {
    return;
  }
  const owner = memberOf(element, "ownerDocument");
  const view = owner.defaultView ?? window;
  const offset = documentOffset(owner) ?? { x: 0, y: 0 };
  return {
    h: Math.floor(box.height),
    w: Math.floor(box.width),
    x: Math.floor(box.left + view.scrollX) + Math.round(offset.x),
    y: Math.floor(box.top + view.scrollY) + Math.round(offset.y),
  };
};

/** Express the point relative to the element, or to an ancestor that contains it. */
const relativePoint = (
  element: Element,
  { x, y }: { x: number; y: number },
  own: Box
) => {
  const place = (box: Box) => ({
    x: Math.max(Math.floor(((x - box.x) / box.w) * scale), 0),
    y: Math.max(Math.floor(((y - box.y) / box.h) * scale), 0),
  });
  let point = place(own);
  let current = memberOf(element, "parentElement");
  for (
    let step = 0;
    current && step < 10 && (point.x > scale || point.y > scale);
    step += 1
  ) {
    const box = boxOf(current);
    point = box ? place(box) : point;
    current = memberOf(current, "parentElement");
  }
  return point;
};

const textOf = (element: Element) => {
  const { alt = "", value = "" } = {
    alt: "alt" in element ? String(element.alt) : "",
    value: "value" in element ? String(element.value || "") : "",
  };
  const text = (memberOf(element, "textContent") || value || alt)
    .replaceAll(/\s+/gu, " ")
    .trim();
  return {
    full: text !== "" && text.length <= textLimit,
    text: text.slice(0, textLimit) || null,
  };
};

/** The text nodes that the reported text of an element comes from. */
const sourcesOf = (element: Element) => {
  const sources: Node[] = [];
  let text = "";
  const read = (node: Node) => {
    if (text.trim().length > textLimit) {
      return;
    }
    if (isElement(node)) {
      for (const child of memberOf(node, "childNodes")) {
        read(child);
      }
    } else if (node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim()) {
      sources.push(node);
      text += node.nodeValue.replaceAll(/\s+/gu, " ");
    }
  };
  read(element);
  return sources;
};

/** Tell a click by a page script from one by an extension or the console. */
const scriptedSource = () => {
  let source = 4;
  for (const line of (new Error("trace").stack ?? "").split("\n")) {
    if (line.includes("://")) {
      source =
        !line.includes("extension") && line.includes(location.origin) ? 1 : 2;
    } else if (/eval|Function|<a|VM\d/u.test(line)) {
      source = 3;
    }
  }
  return source;
};

export const recordClicks = (context: Context, targets: Targets) => {
  const { baseline, clock, emit, scheduler, settings } = context;
  let waiting: (() => void)[] = [];
  let marks: Mark[] = [];

  const flush = () => {
    const ready = waiting;
    waiting = [];
    for (const send of ready) {
      send();
    }
  };
  const handle = (
    event: MouseEvent,
    kind: number,
    root: Document | ShadowRoot
  ) => {
    const target = targets.of(event);
    if (!isElement(target)) {
      return;
    }
    const anchor = memberOf(target, "closest").call(target, "a");
    const link = anchor && isLink(anchor) ? anchor : null;
    const box = boxOf(target);
    const point =
      event.detail === 0 && box
        ? {
            x: Math.round(box.x + box.w / 2),
            y: Math.round(box.y + box.h / 2),
          }
        : pagePoint(event, root);
    const inner = box ? relativePoint(target, point, box) : { x: 0, y: 0 };
    const { full, text } = textOf(target);
    const sources = sourcesOf(target);
    const tag = memberOf(target, "tagName").toLowerCase();
    const reaction = reactive.has(tag) ? 0 : 1;
    const opens = contexts.get(link?.getAttribute("target") ?? "") ?? 0;
    const time = clock(event);
    const trust = event.isTrusted ? 1 : 0;
    const source = settings.diagnostics && !trust ? scriptedSource() : 0;
    const { button, detail } = event;
    const [className, id] = [classOf(target), idOf(target)];
    const href = link ? link.href : null;
    waiting.push(() => {
      const {
        hash,
        id: node,
        privacy,
      } = targets.describe(target, kind, text ?? undefined);
      emit([
        time,
        kind,
        node,
        point.x,
        point.y,
        inner.x,
        inner.y,
        button,
        reaction,
        opens,
        text && mask(text, "click", targets.strictest(sources, privacy)),
        href && cleanUrl(href, settings.drop),
        hash,
        trust,
        full ? 1 : 0,
        box?.w ?? 0,
        box?.h ?? 0,
        tag.slice(0, 10),
        className.slice(0, 50),
        id.slice(0, 25),
        source,
        detail,
      ]);
      baseline.update(kind, point.x, point.y, time);
      marks.push({ context: opens, hash, kind, reaction, time, ...point });
    });
    scheduler.soon(flush);
  };
  return {
    observe(root: Document, until: AbortSignal) {
      const options = { capture: true, until };
      listen(
        context,
        root,
        "click",
        (event) => handle(event, Kind.Click, root),
        options
      );
      listen(
        context,
        root,
        "contextmenu",
        (event) => handle(event, Kind.ContextMenu, root),
        options
      );
    },
    /** Repeat clicks from just before the end of the previous upload. */
    sendTimeline(end: number) {
      marks = marks.filter(({ time }) => time >= Math.max(end - recent, 0));
      for (const mark of marks) {
        if (mark.time <= end) {
          emit(
            [
              mark.time,
              Kind.Timeline,
              mark.kind,
              mark.hash,
              mark.x,
              mark.y,
              mark.reaction,
              mark.context,
            ],
            false
          );
        }
      }
    },
  };
};
