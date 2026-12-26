import { blockedAttributes, readAttributes } from "./attributes.js";
import type { CaptureOptions } from "./attributes.js";
import { absoluteCss, sheetText } from "./css.js";
import { isDocument, isElement, isTag, parentElement } from "./dom.js";
import type { Mirror } from "./mirror.js";
import type { Privacy } from "./privacy.js";
import { NodeKind } from "./protocol.js";
import type { ElementRecord, NodeRecord } from "./protocol.js";

/** Nodes that carry no visual information and can be left out. */
export interface SlimOptions {
  script?: boolean;
  comment?: boolean;
  headFavicon?: boolean;
  headWhitespace?: boolean;
  /** Omit descriptive meta elements in head. */
  headMeta?: boolean;
}

export interface SnapshotOptions extends CaptureOptions {
  /** Leave these elements and their contents out. */
  omitSelector?: string;
  slimDOM?: boolean | SlimOptions;
  /** Leave out what lies deeper than this in a snapshot. Unlimited by default. */
  maxDepth?: number;
}

export interface Serializer {
  mirror: Mirror;
  privacy: Privacy;
  options: SnapshotOptions;
  /** Called for every element before its children are read. */
  onElement?: (element: Element) => void;
}

const visualMeta = new Set(["viewport", "color-scheme", "theme-color"]);

const slimSettings = (setting: SnapshotOptions["slimDOM"]): SlimOptions => {
  if (setting === true) {
    return {
      comment: true,
      headFavicon: true,
      headMeta: true,
      headWhitespace: true,
      script: true,
    };
  }
  return setting || {};
};

const omittedElement = (element: Element, slim: SlimOptions) => {
  if (slim.script) {
    if (isTag(element, "script")) {
      return true;
    }
    if (
      isTag(element, "link") &&
      (element.relList.contains("modulepreload") ||
        (element.relList.contains("preload") &&
          element.getAttribute("as") === "script"))
    ) {
      return true;
    }
  }
  if (slim.headFavicon && isTag(element, "link")) {
    return (
      element.relList.contains("icon") ||
      element.relList.contains("apple-touch-icon") ||
      element.relList.contains("manifest")
    );
  }
  return Boolean(
    slim.headMeta &&
    isTag(element, "meta") &&
    element.closest("head") &&
    !element.hasAttribute("charset") &&
    !visualMeta.has(element.name.toLowerCase())
  );
};

/** Whether settings leave this node out of the recording. */
export const omitted = (node: Node, options: SnapshotOptions) => {
  if (
    options.omitSelector &&
    isElement(node) &&
    node.matches(options.omitSelector)
  ) {
    return true;
  }
  if (!options.slimDOM) {
    return false;
  }
  const slim = slimSettings(options.slimDOM);
  if (isElement(node)) {
    return omittedElement(node, slim);
  }
  if (node.nodeType === Node.COMMENT_NODE) {
    return slim.comment ?? false;
  }
  return Boolean(
    slim.headWhitespace &&
    node.nodeType === Node.TEXT_NODE &&
    node.parentNode &&
    isTag(node.parentNode, "head") &&
    !node.textContent?.trim()
  );
};

const validTag = /^[a-z][\w:.-]*$/iu;

export const textValue = (node: Node, masked: boolean, privacy: Privacy) => {
  const value = node.textContent ?? "";
  const parent = parentElement(node);
  if (parent && isTag(parent, "script")) {
    return value ? "SCRIPT_PLACEHOLDER" : "";
  }
  if (parent && isTag(parent, "style")) {
    return absoluteCss(value, parent.ownerDocument.baseURI);
  }
  if (parent && isTag(parent, "textarea")) {
    return privacy.input(value, parent);
  }
  return masked && value.trim() ? privacy.text(value, parent) : value;
};

const elementRecord = (
  element: Element,
  id: number,
  { options, privacy }: Serializer
) => {
  const tagName = element.localName.toLowerCase();
  const blocked = privacy.blocked(element);
  const isPlain = options.layout !== undefined;
  const attributes = blocked
    ? blockedAttributes(element)
    : readAttributes(element, privacy, options);
  if (blocked && isPlain && !element.hasAttribute("class")) {
    delete attributes.class;
  }
  const node: ElementRecord = {
    attributes,
    childNodes: [],
    id,
    tagName: validTag.test(tagName) ? tagName : "div",
    type: NodeKind.Element,
  };
  if (element.namespaceURI === "http://www.w3.org/2000/svg") {
    node.isSVG = true;
  }
  if (blocked) {
    if (!isPlain) {
      node.needBlock = true;
    }
  } else if (element.shadowRoot) {
    node.isShadowHost = true;
  }
  if (tagName.includes("-") && customElements.get(tagName)) {
    node.isCustom = true;
  }
  return node;
};

const doctype = (node: DocumentType, id: number): NodeRecord => ({
  id,
  name: node.name,
  publicId: node.publicId,
  systemId: node.systemId,
  type: NodeKind.DocumentType,
});

/** Early versions keep the text nodes of a textarea. */
export const keepsAreaText = (
  parent: Node | null,
  { layout }: SnapshotOptions
): parent is HTMLTextAreaElement =>
  layout === "rrweb-alpha" && parent !== null && isTag(parent, "textarea");

export const areaText = (
  node: Node,
  area: HTMLTextAreaElement,
  masked: boolean,
  privacy: Privacy
) => {
  const value = node.textContent ?? "";
  return masked || privacy.maskedInput(area)
    ? privacy.text(value, area)
    : value;
};

const textRecord = (
  node: Node,
  id: number,
  masked: boolean,
  { options, privacy }: Serializer
): NodeRecord => {
  const { parentNode } = node;
  if (keepsAreaText(parentNode, options)) {
    return {
      id,
      textContent: areaText(node, parentNode, masked, privacy),
      type: NodeKind.Text,
    };
  }
  const textContent = textValue(node, masked, privacy);
  if (!parentNode || !isTag(parentNode, "style")) {
    return { id, textContent, type: NodeKind.Text };
  }
  if (options.layout !== "rrweb") {
    const isWhole = parentNode.childNodes.length === 1;
    const rules =
      options.layout && isWhole
        ? sheetText(parentNode.sheet, parentNode.ownerDocument.baseURI)
        : undefined;
    return {
      id,
      isStyle: true,
      textContent: rules || textContent,
      type: NodeKind.Text,
    };
  }
  // The rules are already in the attributes of the style element.
  const { baseURI } = parentNode.ownerDocument;
  const isRead = Boolean(sheetText(parentNode.sheet, baseURI));
  return { id, textContent: isRead ? "" : textContent, type: NodeKind.Text };
};

const describe = (
  node: Node,
  id: number,
  masked: boolean,
  serializer: Serializer
): NodeRecord | undefined => {
  if (isElement(node)) {
    return elementRecord(node, id, serializer);
  }
  switch (node.nodeType) {
    case Node.DOCUMENT_NODE: {
      const record: NodeRecord = {
        childNodes: [],
        id,
        type: NodeKind.Document,
      };
      if (isDocument(node) && node.compatMode !== "CSS1Compat") {
        record.compatMode = node.compatMode;
      }
      return record;
    }
    case Node.DOCUMENT_TYPE_NODE: {
      // SAFETY: nodeType identifies a DocumentType node.
      return doctype(node as DocumentType, id);
    }
    case Node.TEXT_NODE: {
      return textRecord(node, id, masked, serializer);
    }
    case Node.CDATA_SECTION_NODE: {
      return { id, textContent: "", type: NodeKind.Cdata };
    }
    case Node.COMMENT_NODE: {
      return {
        id,
        textContent: masked ? "" : (node.textContent ?? ""),
        type: NodeKind.Comment,
      };
    }
    default: {
      return undefined;
    }
  }
};

/** Serialize one node without children and register its id. */
export const serializeNode = (
  node: Node,
  masked: boolean,
  serializer: Serializer
): NodeRecord | undefined => {
  if (omitted(node, serializer.options)) {
    return;
  }
  const { mirror } = serializer;
  const record = describe(node, mirror.assign(node), masked, serializer);
  if (!record) {
    mirror.forget(node);
    return;
  }
  const owner = node.ownerDocument;
  const hasRoot =
    serializer.options.layout === undefined
      ? owner !== document && mirror.has(owner)
      : mirror.id(owner) > 1;
  if (hasRoot) {
    record.rootId = mirror.id(owner);
  }
  if (isElement(node)) {
    serializer.onElement?.(node);
  }
  return record;
};

/** List the children to record, with the masking state they inherit. */
export const recordedChildren = (
  node: Node,
  masked: boolean,
  { options, privacy }: Serializer
) => {
  if (isElement(node)) {
    // Textarea content is recorded as its value attribute.
    if (
      privacy.blocked(node) ||
      (isTag(node, "textarea") && options.layout !== "rrweb-alpha")
    ) {
      return;
    }
    return {
      children: [...node.childNodes],
      masked: privacy.maskedText(node, masked),
      shadow: node.shadowRoot ? [...node.shadowRoot.childNodes] : [],
    };
  }
  return { children: [...node.childNodes], masked, shadow: [] };
};

/** Serialize a complete subtree in the full snapshot layout. */
export const serializeTree = (
  node: Node,
  masked: boolean,
  serializer: Serializer,
  depth = 0
): NodeRecord | undefined => {
  if (depth >= (serializer.options.maxDepth ?? Number.POSITIVE_INFINITY)) {
    return;
  }
  const record = serializeNode(node, masked, serializer);
  if (!record || !("childNodes" in record)) {
    return record;
  }
  const inside = recordedChildren(node, masked, serializer);
  for (const child of inside?.children ?? []) {
    const value = serializeTree(
      child,
      inside?.masked ?? masked,
      serializer,
      depth + 1
    );
    if (value) {
      record.childNodes.push(value);
    }
  }
  if (inside?.shadow.length && isElement(node) && node.shadowRoot) {
    for (const child of inside.shadow) {
      const value = serializeTree(child, inside.masked, serializer, depth + 1);
      if (value) {
        value.isShadow = true;
        record.childNodes.push(value);
      }
    }
  }
  return record;
};
