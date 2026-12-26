import { replaceCssAddresses } from "@ownside/core/css-addresses";
import { memberOf } from "@ownside/core/forms";

import { frameAddress } from "./frame-address.js";
import { heightOf, widthOf } from "./geometry.js";
import {
  isCode,
  isContentMasked,
  isFieldMasked,
  isInCode,
  isPictureMasked,
  isTextMasked,
  stars,
} from "./masking.js";
import type { NodeOrder } from "./node-order.js";
import type { Stylesheets } from "./stylesheets.js";
import { TreeChanges } from "./tree-changes.js";
import type { TreeSummary } from "./tree-changes.js";

type Attributes = Record<string, string | number | null>;
type Json = string | number | Attributes | SerializedNode | Json[] | null;
/** A node as Matomo's player reads it. Known nodes only have an ID. */
interface SerializedNode {
  [name: string]: Json;
}
type Entries = Map<string, Json>;

const labels = new Set([
  "alt",
  "aria-braillelabel",
  "aria-brailleroledescription",
  "aria-colindextext",
  "aria-description",
  "aria-label",
  "aria-placeholder",
  "aria-roledescription",
  "aria-rowindextext",
  "aria-valuetext",
  "label",
  "placeholder",
  "title",
  "xlink:title",
]);
/** The player does not need these links. */
const skippedLinks = new Set([
  "alternate",
  "dns-prefetch",
  "icon",
  "next",
  "preconnect",
  "preload",
  "prev",
  "search",
]);
const pixel =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+P+/HgAFhAJ/wlseKgAAAABJRU5ErkJggg==";

const isPicture = (element: Element) =>
  element instanceof HTMLImageElement ||
  (element instanceof HTMLInputElement && element.type === "image");
/** The other attributes that can show a picture. */
const showsPicture = (element: Element, name: string) =>
  name === "background" ||
  name === "poster" ||
  name === "srcset" ||
  name === "style" ||
  (element.localName === "image" && /^(?:xlink:)?href$/u.test(name));
const isSearchMeta = (element: Element) => {
  if (element.getAttribute("property")?.includes("og:")) {
    return true;
  }
  const name = element.getAttribute("name")?.toLowerCase() ?? "";
  return ["twitter:", "description", "keywords"].some((part) =>
    name.includes(part)
  );
};
/** Kaspersky's software adds its own stylesheets to pages. */
const isInjectedLink = (element: Element) => {
  const place = (element.getAttribute("href") ?? "")
    .toLowerCase()
    .indexOf(".scr.kaspersky-labs.com");
  return place > 5 && place <= 20;
};
/** Rules that a script added are not in the text of a style element. */
const rulesOf = (element: Element) => {
  if (
    !(element instanceof HTMLStyleElement) ||
    element.textContent?.trim() ||
    !element.sheet?.cssRules.length
  ) {
    return;
  }
  return Array.from(
    element.sheet.cssRules,
    ({ cssText }) => cssText && `${cssText} `
  ).join("");
};
const isInTextArea = ({ parentNode }: Node) =>
  parentNode instanceof HTMLTextAreaElement;
const textOf = (node: Node, isHidden: boolean) => {
  if (isInCode(node)) {
    return "";
  }
  const text = node.textContent ?? "";
  return isHidden || isInTextArea(node) ? stars(text.trim()) : text;
};
const toObject = (entries: Entries): SerializedNode =>
  Object.fromEntries(entries);

interface MirrorOptions {
  capturesText: () => boolean;
  order: NodeOrder;
  stylesheets: Stylesheets;
}

/** Turns the page into Matomo's description of a document and follows its changes. */
export class DomMirror {
  readonly #ids = new WeakMap<Node, number>();
  readonly #options: MirrorOptions;
  #nextId = 1;
  #observer: MutationObserver | undefined;

  constructor(options: MirrorOptions) {
    this.#options = options;
  }

  #valueOf(field: HTMLInputElement, written: string) {
    const type = field.type.toLowerCase();
    const value =
      field.value && (type === "text" || type === "number")
        ? field.value
        : written;
    if (type === "hidden") {
      return "";
    }
    return isFieldMasked(field, this.#options.capturesText())
      ? stars(value, type === "password" && value !== "" && field.value !== "")
      : value;
  }

  #attributesOf(element: Element): Attributes {
    const isHidden = isContentMasked(element);
    const entries = new Map<string, string | number>();
    for (const { name, value } of element.attributes) {
      if (name === "src" && isPicture(element) && isPictureMasked(element)) {
        if (!element.hasAttribute("height")) {
          entries.set("height", heightOf(element));
        }
        if (!element.hasAttribute("width")) {
          entries.set("width", widthOf(element));
        }
        entries.set("src", pixel);
      } else if (showsPicture(element, name) && isPictureMasked(element)) {
        const isStyle = name === "style";
        entries.set(name, isStyle ? replaceCssAddresses(value, () => "") : "");
      } else if (name === "value" && element instanceof HTMLInputElement) {
        entries.set(name, this.#valueOf(element, value));
      } else if (name === "srcdoc" && element instanceof HTMLIFrameElement) {
        entries.set(name, "");
      } else {
        const hides = isHidden && labels.has(name.toLowerCase());
        entries.set(
          name,
          hides ? stars(value) : frameAddress(element, name, value)
        );
      }
    }
    return Object.fromEntries(this.#adjust(element, entries));
  }

  #adjust(element: Element, entries: Map<string, string | number>) {
    if (element instanceof HTMLIFrameElement) {
      if (element.scrollWidth <= 1 || element.scrollHeight <= 1) {
        entries.set("src", "about:blank");
      }
    } else if (element instanceof HTMLMetaElement) {
      if (isSearchMeta(element)) {
        entries.clear();
      }
    } else if (element instanceof HTMLLinkElement) {
      const relation = element.getAttribute("rel")?.toLowerCase() ?? "";
      if (skippedLinks.has(relation) || isInjectedLink(element)) {
        entries.clear();
      }
      if (element.href) {
        this.#options.stylesheets.record(element.href);
        entries.set("url", element.href);
      }
    }
    return entries;
  }

  #describeElement(element: Element, entries: Entries, isDeep: boolean) {
    entries.set("tagName", element.tagName);
    if (isCode(element)) {
      entries.set("attributes", {});
      return;
    }
    const rules = rulesOf(element);
    if (rules !== undefined) {
      entries.set("attributes", {});
      const text = this.#describe(
        document.createTextNode(rules),
        false,
        isContentMasked(element)
      );
      entries.set("childNodes", [toObject(text)]);
      return;
    }
    entries.set("attributes", this.#attributesOf(element));
    if (isDeep && element.hasChildNodes()) {
      const isHidden = isContentMasked(element);
      entries.set(
        "childNodes",
        Array.from(element.childNodes, (child) =>
          toObject(this.#describe(child, true, isHidden))
        )
      );
    }
  }

  #describe(node: Node, isDeep = false, isHidden = false): Entries {
    this.#options.order.meet(node);
    const known = this.#ids.get(node);
    if (known !== undefined) {
      return new Map([["id", known]]);
    }
    const id = this.#nextId;
    this.#nextId += 1;
    this.#ids.set(node, id);
    const entries: Entries = new Map([
      ["nodeType", node.nodeType],
      ["id", id],
    ]);
    if (node instanceof DocumentType) {
      entries.set("name", node.name);
      entries.set("publicId", node.publicId);
      entries.set("systemId", node.systemId);
    } else if (node instanceof Comment) {
      entries.set("textContent", " ");
    } else if (node.nodeType === Node.TEXT_NODE) {
      const isAlone = !isHidden && !isInCode(node) && isTextMasked(node);
      entries.set(
        "textContent",
        isAlone ? stars(node.textContent ?? "") : textOf(node, isHidden)
      );
    } else if (node instanceof Element) {
      this.#describeElement(node, entries, isDeep);
    }
    return entries;
  }

  /** Describe the document as it is now, as JSON. */
  readDocument() {
    const rootId = this.#describe(document).get("id") ?? null;
    const children = Array.from(document.childNodes, (node) =>
      toObject(this.#describe(node, true))
    );
    return JSON.stringify(
      toObject(
        new Map<string, Json>([
          ["rootId", rootId],
          ["children", children],
        ])
      )
    );
  }

  #describePlaces(nodes: readonly Node[]) {
    const { order } = this.#options;
    const groups = new Map<Node, Set<Node>>();
    for (const node of nodes) {
      const parent = memberOf(node, "parentNode");
      if (parent) {
        order.meet(parent);
        const group = groups.get(parent) ?? new Set();
        groups.set(parent, group.add(node));
      }
    }
    const described: SerializedNode[] = [];
    // The player needs every node after the one before it.
    for (const parent of order.arrange(groups.keys())) {
      const group = groups.get(parent) ?? new Set<Node>();
      for (const start of order.arrange(group)) {
        let node: Node | null = group.has(start) ? start : null;
        while (node?.previousSibling && group.has(node.previousSibling)) {
          node = node.previousSibling;
        }
        while (node && group.delete(node)) {
          const entries = this.#describe(node);
          const previous = node.previousSibling;
          entries.set(
            "previousSibling",
            previous && toObject(this.#describe(previous))
          );
          entries.set("parentNode", toObject(this.#describe(parent)));
          described.push(toObject(entries));
          node = node.nextSibling;
        }
      }
    }
    return described;
  }

  #describeAttributes(changed: TreeSummary["attributes"]) {
    const { order } = this.#options;
    const elements = new Map<Element, Attributes>();
    for (const [name, targets] of changed) {
      for (const element of targets) {
        const attributes = elements.get(element) ?? {};
        attributes[name] = this.#attributesOf(element)[name] ?? null;
        elements.set(element, attributes);
      }
    }
    return order.arrange(elements.keys()).map((element) => {
      const entries = this.#describe(element);
      entries.set("attributes", elements.get(element) ?? {});
      return toObject(entries);
    });
  }

  #describeText(node: Node) {
    const entries = this.#describe(node);
    const isHidden = isContentMasked(memberOf(node, "parentNode") ?? node);
    entries.set("textContent", textOf(node, isHidden));
    return toObject(entries);
  }

  #describeChanges(summary: TreeSummary) {
    const groups: (readonly [string, SerializedNode[]])[] = [
      ["rem", summary.removed.map((node) => toObject(this.#describe(node)))],
      ["adOrMo", this.#describePlaces([...summary.added, ...summary.moved])],
      ["att", this.#describeAttributes(summary.attributes)],
      ["text", summary.texts.map((node) => this.#describeText(node))],
    ];
    for (const node of summary.removed) {
      this.#ids.delete(node);
    }
    return groups.filter(([, nodes]) => nodes.length > 0);
  }

  /** Report every change to the document, as JSON. */
  observe(onChange: (changes: string) => void) {
    this.#observer = new MutationObserver((records) => {
      const changes = new TreeChanges(document, records, this.#options.order);
      const groups = this.#describeChanges(changes.summarize());
      if (groups.length > 0) {
        onChange(JSON.stringify(Object.fromEntries(groups)));
      }
    });
    this.#observer.observe(document, {
      attributeOldValue: true,
      attributes: true,
      characterData: true,
      characterDataOldValue: true,
      childList: true,
      subtree: true,
    });
  }

  disconnect() {
    this.#observer?.disconnect();
    this.#observer = undefined;
  }
}
