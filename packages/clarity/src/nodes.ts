import { memberOf } from "@ownside/core/forms";
import { frameAddress } from "@ownside/replay/frame-address";

/** Checks by node type also work for nodes from another document. */
export const isElement = (node: Node): node is Element =>
  memberOf(node, "nodeType") === Node.ELEMENT_NODE;

/** The node that contains this one, also for a form whose fields hide its members. */
export const parentOf = (node: Node) =>
  memberOf(node, "parentElement") ?? memberOf(node, "parentNode");
export const isDocument = (node: Node): node is Document =>
  node.nodeType === Node.DOCUMENT_NODE;
export const isShadowRoot = (node: Node): node is ShadowRoot =>
  node.nodeType === Node.DOCUMENT_FRAGMENT_NODE && "host" in node;
export const isDoctype = (node: Node): node is DocumentType =>
  node.nodeType === Node.DOCUMENT_TYPE_NODE;
export const isFrame = (node: Node): node is HTMLIFrameElement =>
  isElement(node) && node.tagName === "IFRAME";
export const isStyle = (node: Node): node is HTMLStyleElement =>
  isElement(node) && node.tagName === "STYLE";
export const isImage = (node: Node): node is HTMLImageElement =>
  isElement(node) && node.tagName === "IMG";
export const isLink = (node: Node): node is HTMLAnchorElement =>
  isElement(node) && node.tagName === "A";
export const isBox = (node: Node): node is HTMLElement =>
  isElement(node) && "offsetWidth" in node;
export const isField = (node: Node): node is HTMLInputElement =>
  isElement(node) && "type" in node && "value" in node;

/** The iframe element that shows this document, or undefined for the page itself. */
export const frameOf = (doc: Document | null) => {
  try {
    const frame = doc?.defaultView?.frameElement;
    return frame && isFrame(frame) ? frame : undefined;
  } catch {
    // A cross-origin parent hides the element.
  }
};
export const frameDocument = (frame: HTMLIFrameElement) => {
  try {
    return frame.contentDocument ?? undefined;
  } catch {
    // Cross-origin frames stay closed.
  }
};

const omitted = new Set([
  "title",
  "alt",
  "onload",
  "onfocus",
  "onerror",
  "data-drupal-form-submit-last",
  "aria-label",
  "integrity",
  "crossorigin",
  // Holds a whole document, which is recorded and masked as a frame.
  "srcdoc",
]);
export const readAttributes = (element: Element) => {
  const attributes: Record<string, string | undefined> = {};
  for (const { name, value } of memberOf(element, "attributes")) {
    if (!omitted.has(name.toLowerCase())) {
      attributes[name] = frameAddress(element, name, value);
    }
  }
  if (
    element.tagName === "INPUT" &&
    attributes.value === undefined &&
    isField(element) &&
    element.value
  ) {
    attributes.value = element.value;
  }
  return attributes;
};
