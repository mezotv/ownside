import { memberOf } from "@ownside/core/forms";

import { listen } from "./context.js";
import type { Context } from "./context.js";
import {
  frameDocument,
  frameOf,
  isDoctype,
  isDocument,
  isElement,
  isFrame,
  isImage,
  isShadowRoot,
  isStyle,
  parentOf,
  readAttributes,
} from "./nodes.js";
import type { Regions } from "./regions.js";
import type { createRules } from "./rules.js";
import { readSheet } from "./sheets.js";
import type { Sheets } from "./sheets.js";
import { readMeta, readStructuredData } from "./structured.js";
import type { Change } from "./throttle.js";
import { Source } from "./tree.js";
import type { Attributes, NodeData, SourceCode, Tree } from "./tree.js";
import { shortId } from "./visitor.js";

interface Parts {
  /** Record changes that no mutation observer reports. */
  collect: (changes: Change[]) => void;
  /** Note a custom element name the first time it appears. */
  nameElement: (name: string) => void;
  /** Watch a document or shadow root for changes. */
  observe: (root: Document | ShadowRoot) => void;
  regions: Regions;
  rules: ReturnType<typeof createRules>;
  sheets: Sheets;
  tree: Tree;
}

const loadedAttribute = "data-clarity-loaded";
const mediaTags = new Set(["VIDEO", "AUDIO", "SOURCE"]);

const pageAddress = ({ host, pathname, protocol }: URL | Location) =>
  `${protocol}//${host}${pathname}`;

/** Copy single nodes into the tree. Returns nested documents and shadow roots. */
export const createCapture = (context: Context, parts: Parts) => {
  const { tally } = context;
  const { collect, nameElement, observe, regions, rules, sheets, tree } = parts;
  const watchedFrames = new WeakSet<Node>();
  const loaded = new WeakMap<Node, string>();
  const electron = navigator.userAgent.indexOf("Electron") > 0;

  const save = (
    node: Node,
    parent: Node | null | undefined,
    data: NodeData,
    source: SourceCode
  ) => {
    const region = data.attributes?.["data-clarity-region"];
    if (tree.has(node)) {
      tree.update(node, parent ?? null, data, source);
      return;
    }
    if (region !== undefined) {
      regions.add(node, region);
    }
    const record = tree.add(node, parent ?? null, data, source);
    if (
      record?.sized &&
      isImage(node) &&
      !(node.complete && node.naturalWidth)
    ) {
      // Measure the box again once the image has a size.
      listen(context, node, "load", () => {
        loaded.set(node, shortId());
        collect([
          {
            addedNodes: [],
            attributeName: loadedAttribute,
            removedNodes: [],
            target: node,
            type: "attributes",
          },
        ]);
      });
    }
  };

  const visitFrame = (frame: HTMLIFrameElement, data: NodeData) => {
    const content = frameDocument(frame);
    if (!content) {
      return;
    }
    data.attributes = { ...data.attributes, "*O": "true" };
    if (!watchedFrames.has(frame)) {
      watchedFrames.add(frame);
      listen(
        context,
        frame,
        "load",
        () =>
          collect([
            {
              addedNodes: [frame],
              attributeName: null,
              removedNodes: [],
              target: frame,
              type: "childList",
            },
          ]),
        { capture: true }
      );
    }
    return content.readyState === "loading" ? undefined : content;
  };

  const readStyle = (style: HTMLStyleElement) => {
    const text = style.textContent.trim();
    return !text || Object.keys(style.dataset).length || style.id
      ? readSheet(style.sheet, context)
      : text;
  };

  /** Handle the elements that need no further inspection. */
  const visitSpecial = (
    element: Element,
    tag: string,
    attributes: Attributes,
    source: SourceCode
  ) => {
    const parent = parentOf(element);
    const frame = frameOf(element.ownerDocument);
    switch (tag) {
      case "HTML": {
        const name = frame ? "iframe:HTML" : tag;
        save(element, frame ?? parent, { attributes, tag: name }, source);
        return true;
      }
      case "SCRIPT": {
        if (attributes.type === "application/ld+json") {
          readStructuredData(tally, element.textContent);
        }
        return true;
      }
      case "NOSCRIPT": {
        save(element, parent, { attributes: {}, tag, value: "" }, source);
        return true;
      }
      case "META": {
        readMeta(tally, attributes);
        return true;
      }
      case "BASE": {
        const head = tree.recordOf(element.parentElement);
        if (head?.data.attributes) {
          head.data.attributes["*B"] = pageAddress(
            new URL(attributes.href ?? "", document.baseURI)
          );
        }
        return true;
      }
      default: {
        return false;
      }
    }
  };
  /** Electron serves local styles that a player cannot load, so copy them. */
  const inlineLink = (element: Element, data: NodeData) => {
    const sheet =
      electron && data.attributes?.rel === "stylesheet"
        ? [...document.styleSheets].find(
            ({ ownerNode }) => ownerNode === element
          )
        : undefined;
    if (sheet) {
      data.tag = "STYLE";
      data.value = readSheet(sheet, context);
    }
  };
  /** Record one element. Return its shadow root or frame document, if any. */
  const visitElement = (element: Element, source: SourceCode) => {
    const attributes = readAttributes(element);
    const mark = loaded.get(element);
    if (mark !== undefined) {
      attributes[loadedAttribute] = mark;
    }
    const name = memberOf(element, "tagName");
    const svg = element.namespaceURI === "http://www.w3.org/2000/svg";
    const tag = svg ? `svg:${name}` : name;
    if (visitSpecial(element, tag, attributes, source)) {
      return;
    }
    const data: NodeData = { attributes, tag };
    if (tag === "HEAD") {
      const { ownerDocument } = element;
      attributes["*B"] = pageAddress(
        (frameOf(ownerDocument) && ownerDocument.location) || location
      );
    } else if (tag === "LINK") {
      inlineLink(element, data);
    } else if (mediaTags.has(tag) && attributes.src?.startsWith("data:")) {
      attributes.src = "";
    }
    let content: Node | undefined;
    if (isStyle(element)) {
      data.value = readStyle(element);
    } else if (isFrame(element)) {
      content = visitFrame(element, data);
    } else {
      content = memberOf(element, "shadowRoot") ?? undefined;
      if (window.customElements?.get(element.localName)) {
        nameElement(element.localName);
      }
    }
    save(element, parentOf(element), data, source);
    return content;
  };

  const visitDocument = (node: Document, time: number) => {
    if (node === document) {
      rules.scan(node);
    } else {
      rules.scanMasks(node);
    }
    sheets.inspect(node, time);
    observe(node);
  };
  const visitShadowRoot = (
    node: ShadowRoot,
    source: SourceCode,
    time: number
  ) => {
    rules.scan(node);
    // A polyfilled root renders into the page and needs no observer of its own.
    const native = String(node.constructor).includes("[native code]");
    if (native) {
      observe(node);
    }
    save(
      node,
      node.host,
      native
        ? { attributes: { style: "" }, tag: "*S" }
        : { attributes: {}, tag: "*P" },
      source
    );
    sheets.inspect(node, time);
  };
  const visitDoctype = (node: DocumentType, source: SourceCode) => {
    const frame = frameOf(node.ownerDocument);
    const attributes = {
      name: node.name || "HTML",
      publicId: node.publicId,
      systemId: node.systemId,
    };
    save(
      node,
      frame ?? node.parentElement,
      { attributes, tag: `${frame ? "iframe:" : ""}*D` },
      source
    );
  };
  const visitText = (node: Node, source: SourceCode) => {
    const parent = parentOf(node);
    const plain =
      parent &&
      tree.has(parent) &&
      !["NOSCRIPT", "STYLE"].includes(memberOf(parent, "nodeName"));
    if (tree.has(node) || plain) {
      save(node, parent, { tag: "*T", value: node.nodeValue ?? "" }, source);
    }
  };

  return (target: Node, source: SourceCode, time: number): Node | undefined => {
    if (source === Source.Removed && !tree.has(target)) {
      return;
    }
    const styleText =
      source !== Source.Discover &&
      target.nodeType === Node.TEXT_NODE &&
      target.parentElement?.tagName === "STYLE";
    const node = (styleText && target.parentElement) || target;
    if (isElement(node)) {
      return visitElement(node, source);
    }
    if (isDocument(node)) {
      visitDocument(node, time);
    } else if (isShadowRoot(node)) {
      visitShadowRoot(node, source, time);
    } else if (isDoctype(node)) {
      visitDoctype(node, source);
    } else if (node.nodeType === Node.TEXT_NODE) {
      visitText(node, source);
    }
  };
};
