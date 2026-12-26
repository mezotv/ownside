import { fieldsOf, isText, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Logger } from "./logger.js";

const inert = new Set([
  "base",
  "frame",
  "frameset",
  "head",
  "link",
  "meta",
  "script",
  "style",
  "template",
]);
const embedded = new Set(["embed", "iframe", "object"]);
const common = new Set(["class", "dir", "lang", "role", "style", "title"]);
const linkAttributes = ["href", "hreflang", "rel", "target"];
const mediaAttributes = ["autoplay", "controls", "loop", "muted", "preload"];
const imageAttributes = ["height", "sizes", "src", "srcset", "width"];
const specific = new Map([
  ["a", linkAttributes],
  ["area", ["alt", ...linkAttributes]],
  ["audio", ["src", ...mediaAttributes]],
  ["img", ["alt", "decoding", "loading", ...imageAttributes]],
  ["input", ["placeholder"]],
  ["source", ["media", ...imageAttributes]],
  ["textarea", ["placeholder"]],
  [
    "video",
    ["height", "playsinline", "poster", "src", "width", ...mediaAttributes],
  ],
]);

const isSafeAddress = (address: string, isResource: boolean) => {
  // Browsers skip control characters and spaces inside a scheme.
  // oxlint-disable-next-line no-control-regex -- These characters can hide a scheme.
  const text = address.replaceAll(/[\u0000-\u0020]+/gu, "");
  const scheme = /^(?<scheme>[a-z][a-z0-9+.-]*):/iu
    .exec(text)?.[1]
    ?.toLowerCase();
  if (!scheme) {
    return true;
  }
  if (isResource && scheme === "data") {
    return /^data:image\//iu.test(text);
  }
  const allowed = isResource
    ? ["http", "https"]
    : ["http", "https", "mailto", "tel"];
  return allowed.includes(scheme);
};
const areSafeSources = (list: string) =>
  list
    .split(/,\s+|,$/u)
    .map((candidate) => candidate.trim().split(/\s+/u)[0] ?? "")
    .every((address) =>
      isSafeAddress(address.replaceAll(/^,+|,+$/gu, ""), true)
    );
const mayAssign = (element: Element, name: string, value: string) => {
  const attribute = name.toLowerCase();
  const known =
    common.has(attribute) ||
    attribute.startsWith("aria-") ||
    attribute.startsWith("data-") ||
    specific.get(element.localName)?.includes(attribute);
  if (!known) {
    return false;
  }
  if (attribute === "href") {
    return isSafeAddress(value, false);
  }
  if (attribute === "src" || attribute === "poster") {
    return isSafeAddress(value, true);
  }
  return attribute !== "srcset" || areSafeSources(value);
};
const mayChange = ({ localName }: Element, type: Value) => {
  if (embedded.has(localName)) {
    return type === "setStyle" || type === "hide";
  }
  return !(type === "setText" && localName === "html") && !inert.has(localName);
};

interface Applied {
  element: Element;
  undo: () => void;
}
const frame = (task: () => void) => requestAnimationFrame(task);
const styleOf = (element: Element) =>
  element instanceof HTMLElement || element instanceof SVGElement
    ? element.style
    : undefined;
const texts = (value: Value) => listOf(value).filter(isText);

/** Apply the changes of visual experiments, keep them in place and undo them. */
export const createVisualChanges = (logger: Logger) => {
  let applied: Applied[] = [];
  let changes: Fields[] = [];
  let handled: WeakSet<Element>[] = [];
  let observer: MutationObserver | undefined;
  let scheduled = false;

  const remember = (element: Element, undo: () => void) => {
    applied.push({ element, undo });
  };
  const setAttribute = (
    element: Element,
    name: string,
    value: string,
    isFirst: boolean
  ) => {
    if (!mayAssign(element, name, value)) {
      if (isFirst) {
        logger.warn(`Ignoring disallowed attribute: ${name}`);
      }
      return false;
    }
    const previous = element.getAttribute(name);
    if (!isFirst && previous === value) {
      return false;
    }
    element.setAttribute(name, value);
    if (isFirst) {
      remember(element, () => {
        if (previous === null) {
          element.removeAttribute(name);
        } else {
          element.setAttribute(name, previous);
        }
      });
    }
    return true;
  };
  const setText = (element: Element, value: string, isFirst: boolean) => {
    if (!isFirst) {
      if (element.textContent !== value) {
        element.textContent = value;
      }
      return;
    }
    const children = [...element.childNodes];
    element.textContent = value;
    remember(element, () => {
      element.replaceChildren(
        ...children.filter((child) => !child.isConnected)
      );
    });
  };
  const setStyle = (
    element: Element,
    property: string,
    value: string,
    isFirst: boolean
  ) => {
    const style = styleOf(element);
    if (!style) {
      return;
    }
    const previous = style.getPropertyValue(property);
    const priority = style.getPropertyPriority(property);
    if (isFirst || previous !== value) {
      style.setProperty(property, value);
    }
    if (isFirst) {
      remember(element, () => {
        if (previous) {
          style.setProperty(property, previous, priority);
        } else {
          style.removeProperty(property);
        }
      });
    }
  };
  const setClasses = (element: Element, change: Fields, isFirst: boolean) => {
    const { classList } = element;
    const added = texts(change.add).filter((name) => !classList.contains(name));
    classList.add(...added);
    const removed = texts(change.remove).filter((name) =>
      classList.contains(name)
    );
    classList.remove(...removed);
    if (isFirst) {
      remember(element, () => {
        classList.remove(...added);
        classList.add(...removed);
      });
    }
    return added.length + removed.length > 0;
  };
  const change = (item: Fields, element: Element, isFirst: boolean) => {
    if (!mayChange(element, item.type)) {
      if (isFirst) {
        logger.warn(`Ignoring a change of <${element.localName}>`);
      }
      return false;
    }
    switch (item.type) {
      case "setAttribute": {
        const { attribute, value } = item;
        return (
          isText(attribute) &&
          isText(value) &&
          setAttribute(element, attribute, value, isFirst)
        );
      }
      case "setAttributes": {
        const results = Object.entries(fieldsOf(item.attributes)).map(
          ([name, value]) =>
            isText(value) && setAttribute(element, name, value, isFirst)
        );
        return results.includes(true);
      }
      case "setText": {
        setText(element, String(item.value ?? ""), isFirst);
        return false;
      }
      case "setStyle": {
        setStyle(element, String(item.property), String(item.value), isFirst);
        return false;
      }
      case "hide": {
        setStyle(element, "display", "none", isFirst);
        return false;
      }
      case "setClasses": {
        return setClasses(element, item, isFirst);
      }
      default: {
        logger.warn("Ignoring an unsupported change", item.type);
        return false;
      }
    }
  };
  const applyOne = (item: Fields, known: WeakSet<Element>) => {
    if (!item.type || !isText(item.selector) || !item.selector) {
      logger.warn("Skipping a malformed change", item);
      return false;
    }
    let changed = false;
    try {
      for (const element of document.querySelectorAll(item.selector)) {
        const isFirst = !known.has(element);
        known.add(element);
        changed = change(item, element, isFirst) || isFirst || changed;
      }
    } catch (error) {
      logger.error(`Change failed for ${item.selector}`, String(error));
    }
    return changed;
  };
  const applyRound = () =>
    changes
      .map((item, index) => applyOne(item, handled[index] ?? new WeakSet()))
      .includes(true);
  // One change can create the element that another one selects.
  const applyAll = () => {
    let rounds = 0;
    while (rounds < 3 && applyRound()) {
      rounds += 1;
    }
  };
  const undoAll = () => {
    for (const { undo } of applied.toReversed()) {
      undo();
    }
    applied = [];
    handled = [];
  };
  const forgetRemoved = () => {
    const gone = applied.filter(({ element }) => !element.isConnected);
    for (const { element, undo } of gone.toReversed()) {
      undo();
      for (const known of handled) {
        known.delete(element);
      }
    }
    applied = applied.filter((entry) => !gone.includes(entry));
  };
  const watched = {
    attributes: true,
    characterData: true,
    childList: true,
    subtree: true,
  };
  const renew = () => {
    scheduled = false;
    if (changes.length > 0) {
      observer?.disconnect();
      forgetRemoved();
      applyAll();
      if (document.body) {
        observer?.observe(document.body, watched);
      }
    }
  };
  const schedule = () => {
    if (!scheduled) {
      scheduled = true;
      frame(renew);
    }
  };
  const watch = () => {
    if (changes.length === 0) {
      return;
    }
    observer ??= new MutationObserver(schedule);
    if (document.body) {
      observer.observe(document.body, watched);
    } else {
      schedule();
    }
  };
  return {
    apply(next: Fields[]) {
      observer?.disconnect();
      undoAll();
      changes = [...next];
      handled = changes.map(() => new WeakSet());
      applyAll();
      watch();
    },
    revert() {
      observer?.disconnect();
      undoAll();
      changes = [];
      observer = undefined;
    },
  };
};
export type VisualChanges = ReturnType<typeof createVisualChanges>;
