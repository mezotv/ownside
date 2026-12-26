import { later } from "@ownside/core/client";
import type { Value } from "@ownside/core/values";
import { isPassiveAttribute } from "@ownside/widget/markup";

import {
  hideUntilChanged,
  limitRate,
  markedBy,
  markerOf,
  styleFor,
  withVisibility,
} from "./change-tools.js";
import type { ChangeContext } from "./change-tools.js";
import { canRunCode, passiveMarkup } from "./markup.js";
import type { Change } from "./project.js";
import type { Applier } from "./runtime.js";
import { globalValue } from "./urls.js";

interface Original {
  class?: string;
  href?: string;
  html?: string;
  srcset?: string;
  style?: string;
  text?: ChildNode[];
}
/** What each change replaced, for the pages that undo their changes. */
const originals = new WeakMap<Element, Map<string, Original>>();

const everything = {
  attributes: true,
  characterData: true,
  childList: true,
  subtree: true,
};
type Media = HTMLImageElement | HTMLSourceElement;
const isMedia = (element: Element): element is Media =>
  "srcset" in element && "src" in element;

interface Edit {
  /** The project came from the network, so its values must not run code. */
  isDownloaded: boolean;
  marker: string;
  original: Original;
}
const setAttribute = (
  element: Element,
  name: string,
  value: string,
  { isDownloaded, marker, original }: Edit
) => {
  const isHarmless = name === "class" || name === "style";
  if (isDownloaded && !isHarmless && canRunCode(element)) {
    throw new Error(
      `A downloaded project cannot change a <${element.localName}>`
    );
  }
  switch (name) {
    case "class": {
      original.class = element.getAttribute("class") ?? "";
      element.setAttribute("class", value);
      break;
    }
    case "href": {
      if (isDownloaded && !isPassiveAttribute(name, value)) {
        throw new Error(`An address of a downloaded project is refused`);
      }
      original.href = element.getAttribute("href") ?? "";
      element.setAttribute("href", value);
      break;
    }
    case "html": {
      if (isDownloaded) {
        original.text = [...element.childNodes];
        element.replaceChildren(passiveMarkup(value));
      } else {
        original.html = element.innerHTML;
        element.innerHTML = value;
      }
      for (const child of element.querySelectorAll("*")) {
        child.setAttribute(marker, "");
      }
      break;
    }
    case "src":
    case "srcset": {
      if (isMedia(element)) {
        original.srcset = name === "src" ? element.src : element.srcset;
        element.srcset = value;
      }
      break;
    }
    case "style": {
      break;
    }
    case "text": {
      original.text = [...element.childNodes];
      element.textContent = value;
      break;
    }
    default: {
      throw new Error(`Unrecognized attribute: ${name}`);
    }
  }
};
const isStyled = (element: Element): element is HTMLElement | SVGElement =>
  "style" in element;
const change = (
  element: Element,
  definition: Change,
  { isDownloaded, isRepeat }: { isDownloaded: boolean; isRepeat: boolean }
) => {
  const marker = markerOf(definition);
  const original: Original = {};
  const edit = { isDownloaded, marker, original };
  const entries: [string, Value][] = Object.entries(
    definition.attributes ?? {}
  );
  for (const [name, value] of entries) {
    setAttribute(element, name, String(value), edit);
  }
  if (isStyled(element)) {
    const { cssText } = element.style;
    const style = styleFor(cssText, definition);
    if (style !== undefined) {
      original.style = cssText;
      element.style.cssText = style;
    }
  }
  element.setAttribute(marker, "");
  const known = originals.get(element) ?? new Map<string, Original>();
  originals.set(element, known);
  if (!isRepeat || !known.size) {
    known.set(definition.id, original);
  }
};

const isNextPage = () =>
  "next" in window && Boolean(globalValue("next.version"));
/** Next.js may have changed the style since, so restore only our properties. */
const restoreProperties = (
  element: HTMLElement | SVGElement,
  before: string,
  definition: Change
) => {
  const original = document.createElement("div").style;
  const changed = document.createElement("div").style;
  original.cssText = before;
  changed.cssText = styleFor(before, definition) ?? "";
  for (const name of [...original, ...changed]) {
    const value = original.getPropertyValue(name);
    const priority = original.getPropertyPriority(name);
    if (
      value !== changed.getPropertyValue(name) ||
      priority !== changed.getPropertyPriority(name)
    ) {
      element.style.setProperty(name, value, priority);
    }
  }
};
const restore = (element: Element, definition: Change, original: Original) => {
  const { class: classes, href, html, srcset, style, text } = original;
  if (classes !== undefined) {
    element.setAttribute("class", classes);
  }
  if (href !== undefined) {
    element.setAttribute("href", href);
  }
  if (html !== undefined) {
    element.innerHTML = html;
  }
  if (srcset !== undefined && isMedia(element)) {
    element.srcset = srcset;
  }
  if (text) {
    element.replaceChildren(...text);
  }
  if (style !== undefined && isStyled(element)) {
    if (isNextPage()) {
      restoreProperties(element, style, definition);
    } else {
      element.style.cssText = style;
    }
  }
};

/** Change elements now, when they appear, and whenever the page resets them. */
export const attributeChange = (
  source: Change,
  context: ChangeContext
): Applier => {
  const { runtime, startTime } = context;
  const { isDownloaded, observer } = runtime;
  const definition = withVisibility(source);
  const { attributes = {}, css = {}, selector = "" } = definition;
  const stopped = new AbortController();
  const signal = AbortSignal.any([runtime.signal, stopped.signal]);
  const cancel = () => stopped.abort();
  const countRound = limitRate(context, definition, cancel);
  const marker = markerOf(definition);
  const replacesContent = "text" in attributes || "html" in attributes;
  let show: (() => void) | undefined;

  const keep = (element: Element) => {
    const connect = (observing: MutationObserver) => {
      later(signal, 0, () => observing.observe(element, everything));
    };
    const mutations = new MutationObserver((_records, self) => {
      countRound();
      self.disconnect();
      change(element, definition, { isDownloaded, isRepeat: true });
      connect(self);
    });
    connect(mutations);
    signal.addEventListener("abort", () => mutations.disconnect());
  };
  const apply = (element: Element) => {
    if (element.hasAttribute(marker)) {
      return;
    }
    countRound();
    change(element, definition, { isDownloaded, isRepeat: false });
    keep(element);
  };
  return {
    apply() {
      const { promise, reject, resolve } = Promise.withResolvers<null>();
      const applyTo = (element: Element) => {
        try {
          apply(element);
          resolve(null);
        } catch (error) {
          reject(error);
        }
      };
      if (!Object.keys(attributes).length && !Object.keys(css).length) {
        resolve(null);
        return promise;
      }
      if (replacesContent) {
        show = hideUntilChanged(definition);
      }
      const stop = observer.observe(selector, applyTo, {
        waitForHydration: replacesContent,
      });
      signal.addEventListener("abort", stop, { once: true });
      for (const element of document.querySelectorAll(selector)) {
        if (
          !replacesContent ||
          observer.hydration.isReady(element, startTime)
        ) {
          applyTo(element);
        }
      }
      return promise;
    },
    cancel,
    undo() {
      show?.();
      let marked = markedBy(definition);
      while (marked.length) {
        for (const element of marked) {
          const known = originals.get(element);
          const original = known?.get(definition.id);
          if (original) {
            restore(element, definition, original);
          }
          element.removeAttribute(marker);
          known?.delete(definition.id);
        }
        marked = markedBy(definition);
      }
    },
  };
};
