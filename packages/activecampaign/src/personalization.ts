import { memberOf } from "@ownside/core/forms";
import { request } from "@ownside/core/request";
import {
  fieldsOf,
  isText,
  listOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Visitor } from "./visitor.js";

const endpoint =
  "https://personalization-wp-service.cluster.app-us1.com/personalize";

interface Change {
  href?: string | undefined;
  html?: string | undefined;
  selector: string;
  src?: string | undefined;
  style: Fields;
}

const schemes = new Set(["blob:", "http:", "https:", "mailto:", "tel:"]);
const isSafe = (address: string) => {
  try {
    const { href, protocol } = new URL(address, location.href);
    return schemes.has(protocol) || href.startsWith("data:image/");
  } catch {
    return false;
  }
};

const readChange = (element: Fields): Change => {
  const attributes = fieldsOf(element.attributes);
  const source = textOf(attributes.src);
  return {
    href: textOf(attributes.href),
    html: textOf(element.innerHTML),
    selector: textOf(element.selector) ?? "",
    src: source !== undefined && isSafe(source) ? source : undefined,
    style: fieldsOf(attributes.style),
  };
};

const find = (selector: string) => {
  try {
    const node = document.querySelector(selector);
    return node instanceof HTMLElement ? node : undefined;
  } catch {
    // The account saved a selector that this browser cannot read.
  }
};

// SVG animations can set an address after this check, and templates hide markup.
const activeElements =
  "script, iframe, object, embed, base, meta, template, animate, set";

/** Parse account markup without the parts that run code. */
const inertMarkup = (html: string) => {
  const { body } = new DOMParser().parseFromString(html, "text/html");
  for (const node of body.querySelectorAll(activeElements)) {
    node.remove();
  }
  for (const node of body.querySelectorAll("*")) {
    for (const name of node.getAttributeNames()) {
      if (
        /^on|^srcdoc$/iu.test(name) ||
        (/^(?:.*:href|href|src|action|formaction)$/iu.test(name) &&
          !isSafe(node.getAttribute(name) ?? ""))
      ) {
        node.removeAttribute(name);
      }
    }
  }
  return body;
};

type Undo = () => void;

const setSource = (image: HTMLImageElement, source: string) => {
  image.src = source;
  if (Object.hasOwn(image.dataset, "src")) {
    image.dataset.src = source;
  }
  if (image.srcset) {
    image.srcset = image.srcset
      .split(" ")
      .map((part) =>
        !part || /^\d*(?:\.\d+)?[xw],?$/u.test(part) ? part : source
      )
      .join(" ");
  }
};

const setStyles = (node: HTMLElement, style: Fields, undo: Undo[]) => {
  const current = getComputedStyle(node);
  for (const [key, value] of Object.entries(style)) {
    const name = key.replaceAll(/[A-Z]/gu, "-$&").toLowerCase();
    if (isText(value) && current.getPropertyValue(name) !== value) {
      const before = node.style.getPropertyValue(name);
      const priority = node.style.getPropertyPriority(name);
      node.style.setProperty(
        name,
        key === "backgroundImage" && !value.startsWith("url")
          ? `url(${value})`
          : value
      );
      undo.push(() => node.style.setProperty(name, before, priority));
    }
  }
};

/** Put attributes back to their present values, or remove those that are missing now. */
const keepAttributes = (
  node: HTMLElement,
  names: readonly string[],
  undo: Undo[]
) => {
  for (const name of names) {
    const before = node.getAttribute(name);
    undo.push(() => {
      if (before === null) {
        node.removeAttribute(name);
      } else {
        node.setAttribute(name, before);
      }
    });
  }
};

const apply = (node: HTMLElement, change: Change, undo: Undo[]) => {
  setStyles(node, change.style, undo);
  if (change.src && node instanceof HTMLImageElement) {
    keepAttributes(node, ["src", "srcset", "data-src"], undo);
    setSource(node, change.src);
  }
  // Text in an empty script would run.
  const isScript = node.localName === "script";
  if (change.html && !isScript && change.html !== node.innerHTML) {
    const before = [...node.childNodes];
    // New content can hold a field that hides the method of its form.
    const replace = (nodes: Iterable<Node>) =>
      memberOf(node, "replaceChildren").call(node, ...nodes);
    replace(inertMarkup(change.html).childNodes);
    undo.push(() => replace(before));
  }
  if (change.href && node instanceof HTMLAnchorElement && isSafe(change.href)) {
    keepAttributes(node, ["href"], undo);
    node.href = change.href;
  }
};

/**
 * Apply the account's content changes, and keep page code from undoing the images. When the
 * signal aborts, the page gets its own content back.
 */
export const startPersonalization = (visitor: Visitor, signal: AbortSignal) => {
  const { account, email, id, url } = visitor;
  const sources = new Map<Node, string>();
  const observer = new MutationObserver((records) => {
    for (const { target } of records) {
      const wanted = sources.get(target);
      if (
        wanted &&
        target instanceof HTMLImageElement &&
        !target.src.includes(wanted)
      ) {
        setSource(target, wanted);
      }
    }
  });
  const undo: Undo[] = [];
  signal.addEventListener(
    "abort",
    () => {
      observer.disconnect();
      for (const revert of undo.splice(0).toReversed()) {
        revert();
      }
    },
    { once: true }
  );

  const load = async () => {
    // The address of the page must not add parameters of its own.
    const query = new URLSearchParams(
      Object.entries({ email, trackId: account, url, visitorId: id }).flatMap(
        ([name, value]) => (value ? [[name, String(value)]] : [])
      )
    );
    const { text } = await request({
      headers: { accept: "application/json" },
      method: "GET",
      signal,
      url: `${endpoint}?${query}`,
    });
    if (signal.aborted) {
      return;
    }
    observer.disconnect();
    sources.clear();
    for (const element of listOf(parseFields(text)?.elements)) {
      const change = readChange(fieldsOf(element));
      const node = change.selector ? find(change.selector) : undefined;
      if (node) {
        apply(node, change, undo);
        if (change.src && node instanceof HTMLImageElement) {
          sources.set(node, change.src);
          observer.observe(node, {
            attributeFilter: ["src", "srcset"],
            attributes: true,
          });
        }
      }
    }
  };
  return { load, update: load };
};
