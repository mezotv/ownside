import { every } from "@ownside/core/client";
import type { Value } from "@ownside/core/values";

import type { createCoreTools } from "./core-tools.js";
import { closestTo, findAllIn, findIn, isMatch, parentOf } from "./elements.js";
import { number } from "./matchers.js";
import type { Runtime } from "./runtime.js";
import { createStyle } from "./styles.js";

type Seen = (
  view: false | [seen: true, horizontal: string, vertical: string]
) => void;
interface Watched {
  onView: Seen;
  element: HTMLElement;
  last: string;
}
export interface Animation {
  done?: () => void;
  duration?: number;
}
const viewInterval = 1000;
const emptyTags =
  "area|br|col|embed|hr|img|input|link|meta|param|source|track|wbr";
const closedTag = new RegExp(
  `<(?!${emptyTags})(?<all>(?<name>[\\w:]+).*)/$`,
  "isu"
);
/** Write short tags such as `<b/>` in full. */
const openShortTags = (markup: string) =>
  markup
    .split(">")
    .map((part, index, parts) =>
      index + 1 < parts.length && part.endsWith("/")
        ? part.replace(closedTag, "<$<all>></$<name>")
        : part
    )
    .join(">");

const isElement = (node: Node): node is Element => node instanceof Element;
/** Read markup that a template wrote, with short tags such as `<b/>`. */
const contentOf = (markup = "") => {
  const template = document.createElement("template");
  // The browser does not run scripts that it reads this way.
  template.innerHTML = openShortTags(markup);
  return template.content;
};
const windowScroll = () => {
  const { clientLeft, clientTop } = document.documentElement;
  return { left: scrollX - clientLeft, top: scrollY - clientTop };
};
const offset = (element: Element) => {
  const { left, top } = element.getBoundingClientRect();
  const scroll = windowScroll();
  return { left: left + scroll.left, top: top + scroll.top };
};
/** The size of the content, without padding and border. */
const size = (element: HTMLElement) => {
  const style = getComputedStyle(element);
  return {
    height:
      element.offsetHeight -
      number(style.borderTopWidth) -
      number(style.borderBottomWidth) -
      number(style.paddingTop) -
      number(style.paddingBottom),
    width:
      element.offsetWidth -
      number(style.borderLeftWidth) -
      number(style.borderRightWidth) -
      number(style.paddingLeft) -
      number(style.paddingRight),
  };
};
const animate = (
  step: (part: number) => void,
  { done, duration = 200 }: Animation = {}
) => {
  const start = Date.now();
  const run = () => {
    const part = Math.min((Date.now() - start) / duration, 1);
    step(part);
    if (part < 1) {
      requestAnimationFrame(run);
    } else {
      done?.();
    }
  };
  run();
};
const extractScripts = (nodes: Iterable<Node>) => {
  const scripts: HTMLScriptElement[] = [];
  const nonScripts: Element[] = [];
  for (const node of nodes) {
    if (node instanceof HTMLScriptElement) {
      scripts.push(node);
    } else if (isElement(node)) {
      nonScripts.push(node);
      for (const script of node.querySelectorAll("script")) {
        scripts.push(script);
        script.remove();
      }
    }
  }
  return { nonScripts, scripts };
};
const appendNodes = (parent: Element, nodes: Iterable<Node>) =>
  parent.append(...nodes);
/** Which part of the window an element of the page is in. */
const viewOf = (element: HTMLElement): [string, string] | undefined => {
  const { height, width } = size(element);
  const { left, top } = offset(element);
  const right = left + width;
  const bottom = top + height;
  const lastX = scrollX + innerWidth;
  const lastY = scrollY + innerHeight;
  if (bottom <= scrollY || top >= lastY || right <= scrollX || left >= lastX) {
    return undefined;
  }
  const startsInside = [scrollX <= left, scrollY <= top];
  const inWidth = lastX < right ? "left" : "both";
  const inHeight = lastY < bottom ? "top" : "both";
  return [
    startsInside[0] ? inWidth : "right",
    startsInside[1] ? inHeight : "bottom",
  ];
};

/** The functions of `DYO.DOM`, which variation templates use. */
export const createDomTools = (
  { nonce, signal }: Runtime,
  {
    loadScriptWithUrl,
    safeEval,
  }: Pick<ReturnType<typeof createCoreTools>, "loadScriptWithUrl" | "safeEval">
) => {
  let watched: Watched[] = [];
  let stop: (() => void) | undefined;
  const look = () => {
    for (const item of watched) {
      if (document.body.contains(item.element)) {
        const view = viewOf(item.element);
        const name = view?.join("-") ?? "";
        if (name !== item.last) {
          item.last = name;
          item.onView.call(item.element, view ? [true, ...view] : false);
        }
      }
    }
  };
  return {
    animate,
    appendChildWithoutTag(parent: Element, markup: string, isPlain = false) {
      parent.append(contentOf(isPlain ? markup : decodeURIComponent(markup)));
    },
    appendNodes,
    /** Scripts run only through the hooks. */
    appendNodesWithScripts(parent: Element, nodes: Iterable<Node>) {
      const { nonScripts, scripts } = extractScripts(nodes);
      appendNodes(parent, nonScripts);
      for (const { src, text } of scripts) {
        if (src) {
          loadScriptWithUrl(src);
        } else {
          void safeEval(text);
        }
      }
    },
    closest: (element: Element | null, selector: string) =>
      element && closestTo(element, selector),
    extractScripts,
    inView: {
      monitor(element: HTMLElement, onView: Seen) {
        watched.push({ element, last: "", onView });
        stop ??= every(signal, viewInterval, look);
      },
      stopMonitor(element: HTMLElement) {
        watched = watched.filter((item) => item.element !== element);
        if (!watched.length) {
          stop?.();
          stop = undefined;
        }
      },
    },
    matches: (element: Element, selector: string) => isMatch(element, selector),
    nodesFromMarkup: (markup: string) => [...contentOf(markup).childNodes],
    offset,
    parentsBySelector(element: Element, selector: string) {
      const parents: Element[] = [];
      for (let parent = parentOf(element); parent; parent = parentOf(parent)) {
        if (isMatch(parent, selector)) {
          parents.push(parent);
        }
      }
      return parents;
    },
    position: ({ offsetLeft, offsetTop }: HTMLElement) => ({
      left: offsetLeft,
      top: offsetTop,
    }),
    prependNodes(parent: Element, nodes: Iterable<Node>) {
      for (const node of nodes) {
        parent.prepend(node);
      }
    },
    queryNodes: (nodes: Iterable<Node>, selector: string) =>
      [...nodes]
        .filter(isElement)
        .map((node) => findIn(node, selector))
        .find(Boolean) ?? null,
    queryNodesAll: (nodes: Iterable<Element>, selector: string) =>
      [...nodes].flatMap((node) => findAllIn(node, selector)),
    ready(task: () => void) {
      if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", task, { signal });
      } else {
        task();
      }
    },
    scriptTagWithCode(code: string) {
      const script = document.createElement("script");
      script.text = code;
      return script;
    },
    setAttrOnNodes(
      nodes: Iterable<Node>,
      name: string,
      value: Value,
      except: string[] = []
    ) {
      for (const node of nodes) {
        if (
          isElement(node) &&
          value !== undefined &&
          value !== null &&
          !except.includes(node.localName)
        ) {
          node.setAttribute(name, String(value));
        }
      }
    },
    setInnerHtml: (element: Element, markup?: string) =>
      element.replaceChildren(contentOf(markup)),
    size,
    slideDown(element: HTMLElement) {
      const { overflow } = getComputedStyle(element);
      Object.assign(element.style, {
        display: "block",
        opacity: "0",
        overflow: "hidden",
      });
      requestAnimationFrame(() => {
        const height = element.offsetHeight;
        Object.assign(element.style, { height: "0px", opacity: "1" });
        animate(
          (part) => {
            element.style.height = `${height * part}px`;
          },
          {
            done: () =>
              Object.assign(element.style, { height: `${height}px`, overflow }),
          }
        );
      });
    },
    /** The original stops with an error before the element moves. */
    slideUp(element: HTMLElement) {
      const { overflow } = getComputedStyle(element);
      element.style.overflow = "hidden";
      const height = element.offsetHeight;
      animate(
        (part) => {
          element.style.height = `${height * (1 - part)}px`;
        },
        {
          done: () =>
            Object.assign(element.style, {
              display: "none",
              height: `${height}px`,
              overflow,
            }),
        }
      );
    },
    styleTagWithCss(css: string) {
      const style = createStyle(css, nonce);
      style.setAttribute("rel", "stylesheet");
      return style;
    },
    triggerEvent: (type: string, target: EventTarget, detail: Value = null) =>
      target.dispatchEvent(
        new CustomEvent(type, { bubbles: true, cancelable: true, detail })
      ),
    triggerMouseEvent: (type: string, target: EventTarget, buttons = 0) =>
      target.dispatchEvent(new MouseEvent(type, { buttons })),
    windowScroll,
  };
};
