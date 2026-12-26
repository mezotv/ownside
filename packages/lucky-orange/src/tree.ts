import type { Fields } from "@ownside/core/values";
import { isElement, isTag } from "@ownside/replay/dom";
import { frameAddress } from "@ownside/replay/frame-address";

import type { Root } from "./describe.js";
import {
  hideAttributes,
  hidesAttribute,
  hideWritten,
  isSensitive,
  isWritten,
  scramble,
} from "./privacy.js";
import { sizedStyle } from "./sizes.js";

const html = "http://www.w3.org/1999/xhtml";
const attributeName = /^[A-Za-z_][-\w:]*$/u;
const repeatedSpace = /(?<space>[\t\n\r ])\k<space>+/gu;

export interface NodeRecord extends Fields {
  i: number;
}
export interface DescribeOptions {
  /** A known node is described by its ID only. */
  compact?: boolean;
  parent?: boolean;
  recursive?: boolean;
  sibling?: boolean;
}

/** Text of one style sheet. The rules of another origin are not readable. */
const readSheet = (sheet: CSSStyleSheet) => {
  try {
    return { text: Array.from(sheet.cssRules, (rule) => rule.cssText) };
  } catch {
    return { url: sheet.href ?? undefined };
  }
};
export const readSheets = (sheets: readonly CSSStyleSheet[]) => {
  const read = sheets.map(readSheet);
  return {
    sheets: read.map(({ text = [] }) => text.join("\n")),
    urls: read.flatMap(({ url }) => (url ? [url] : [])),
  };
};
const sheetFields = (root: Root): Fields => {
  const { sheets, urls } = readSheets(root.adoptedStyleSheets);
  return {
    ...(sheets.length > 0 && { ss: sheets }),
    ...(urls.length > 0 && { ssUrls: urls }),
  };
};

export const isRecordedAttribute = (name: string) => attributeName.test(name);
const declaredMode = (node: Node) =>
  isTag(node, "template")
    ? node.getAttribute("shadowrootmode") || node.getAttribute("shadowroot")
    : null;
/** A template that would have become a shadow root if the parser had seen it. */
const declaredRoot = (element: Element) =>
  isTag(element, "template")
    ? undefined
    : [...element.children].find((child) => declaredMode(child));

const readAttributes = (element: Element, hidden: boolean) => {
  const attributes = new Map<string, string>();
  for (const { name, value } of element.attributes) {
    if (isRecordedAttribute(name) && !hidesAttribute(element, name)) {
      attributes.set(name, frameAddress(element, name, value));
    }
  }
  if (hidden) {
    hideAttributes(element.tagName, attributes);
  }
  const style = sizedStyle(element);
  if (style !== undefined) {
    attributes.set("style", style);
  }
  return attributes;
};

export interface TreeOptions {
  /** IDs are shared, so that every part of the recording names a node the same. */
  ids: WeakMap<Node, number>;
  onFrame: (frame: HTMLIFrameElement) => void;
  /** Hide all text except in elements that a class opens. */
  scrambled: boolean;
}

/** Describe one document or shadow root. Each counts its own nodes. */
export const createTree = (
  root: Root,
  { ids, onFrame, scrambled }: TreeOptions
) => {
  let count = 0;
  /** Where removed nodes were. A change is read after it happened, maybe without a parent. */
  const places = new WeakMap<Node, Node>();
  /** Inline scripts can hold private data that no class rule marks. */
  const isScriptText = (node: Node) => {
    const parent = node.parentNode ?? places.get(node);
    return parent !== undefined && isElement(parent)
      ? parent.localName === "script"
      : false;
  };
  const isHidden = (node: Node) =>
    isSensitive(node, scrambled, places) ||
    isWritten(node.parentNode ?? places.get(node) ?? null, places);
  const identify = (node: Node) => {
    count += 1;
    ids.set(node, count);
    return count;
  };

  const describeText = (node: Node) => {
    if (isScriptText(node)) {
      return "";
    }
    const text = (node.textContent ?? "").replaceAll(repeatedSpace, "$<space>");
    if (isWritten(node, places)) {
      return hideWritten(text);
    }
    const isStyle = node.parentNode?.nodeName === "STYLE";
    return !isStyle && isHidden(node) ? scramble(text) : text;
  };
  const describeElement = (element: Element): Fields => {
    const attributes = readAttributes(element, isHidden(element));
    return {
      g: element.tagName,
      ...(element.namespaceURI !== html && { ns: element.namespaceURI }),
      ...((attributes.size > 0 || element.attributes.length > 0) && {
        a: Object.fromEntries(attributes),
      }),
      ...(element.shadowRoot && sheetFields(element.shadowRoot)),
      ...(isTag(element, "style") &&
        element.sheet && { sr: readSheet(element.sheet).text }),
    };
  };
  const steps = {
    all: (nodes: Iterable<Node>, options: DescribeOptions) =>
      Array.from(nodes, (node) => steps.describe(node, options)).filter(
        (record) => record !== null
      ),
    children(element: Element, options: DescribeOptions): Fields {
      const { shadowRoot } = element;
      if (!element.hasChildNodes() && !shadowRoot?.hasChildNodes()) {
        return {};
      }
      const declared = shadowRoot ? undefined : declaredRoot(element);
      const children = steps.all(
        [...element.childNodes].filter((child) => child !== declared),
        options
      );
      const inner =
        declared && isTag(declared, "template") ? declared.content : shadowRoot;
      const hidden = inner ? steps.all(inner.childNodes, options) : [];
      return { c: children, ...(hidden.length > 0 && { sc: hidden }) };
    },
    describe(node: Node, options: DescribeOptions = {}): NodeRecord | null {
      if (node.nodeType === Node.COMMENT_NODE) {
        return null;
      }
      const known = ids.get(node);
      const record: NodeRecord = { i: known ?? identify(node) };
      steps.place(node, record, options);
      if (options.compact && known !== undefined) {
        return record;
      }
      record.n = node.nodeType;
      if (node.nodeType === Node.DOCUMENT_TYPE_NODE) {
        // SAFETY: Only document types have this node type.
        const { name, publicId, systemId } = node as DocumentType;
        return Object.assign(record, { name, publicId, systemId });
      }
      if (isElement(node)) {
        Object.assign(record, describeElement(node));
        if (options.recursive) {
          Object.assign(record, steps.children(node, options));
        }
        if (isTag(node, "iframe")) {
          onFrame(node);
        }
      } else if (node.nodeType === Node.TEXT_NODE) {
        record.t = describeText(node);
      }
      return record;
    },
    /** Name the neighbors of a node and the kind of its shadow root. */
    place(node: Node, record: NodeRecord, options: DescribeOptions) {
      const declared = isElement(node) ? declaredRoot(node) : undefined;
      if (isElement(node) && node.shadowRoot) {
        record.sh = true;
      } else if (declared) {
        record.dsd = declaredMode(declared);
      }
      if (options.parent && node.parentNode) {
        record.parentNode = steps.describe(node.parentNode, { compact: true });
      }
      if (options.sibling && node.previousSibling) {
        record.previousSibling = steps.describe(node.previousSibling, {
          compact: true,
        });
      }
    },
  };

  return {
    describe: steps.describe,
    idOf: (node: Node) => ids.get(node),
    identify,
    isHidden,
    /** Remember where the nodes of these changes were. */
    remember(records: readonly MutationRecord[]) {
      for (const { addedNodes, removedNodes, target, type } of records) {
        if (type === "childList") {
          for (const node of [...addedNodes, ...removedNodes]) {
            places.set(node, target);
          }
        }
      }
    },
    root,
    /** Describe everything. */
    whole: () => ({
      children: steps.all(root.childNodes, { recursive: true }),
      ...sheetFields(root),
    }),
  };
};
export type Tree = ReturnType<typeof createTree>;
