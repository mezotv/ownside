// Nodes in same-origin frames belong to another realm, where instanceof fails.
export const isElement = (node: Node): node is Element => node.nodeType === 1;

export const isDocument = (node: Node): node is Document => node.nodeType === 9;

export const isShadowRoot = (node: Node): node is ShadowRoot =>
  node.nodeType === 11 && "host" in node;

export const isTag = <Tag extends keyof HTMLElementTagNameMap>(
  node: Node,
  tag: Tag
): node is HTMLElementTagNameMap[Tag] =>
  isElement(node) &&
  node.localName === tag &&
  node.namespaceURI === "http://www.w3.org/1999/xhtml";

/** The parent element, continuing from a shadow root to its host. */
export const parentElement = (node: Node): Element | null => {
  const parent = node.parentNode;
  if (!parent) {
    return null;
  }
  if (isElement(parent)) {
    return parent;
  }
  return isShadowRoot(parent) ? parent.host : null;
};

/**
 * Whether the rules above a frame are out of reach. A document that has left the page
 * keeps its nodes, but no longer leads to the frame that held it.
 */
export const isDetachedPage = (node: Node) =>
  isDocument(node) && node !== document && !node.defaultView?.frameElement;

/** The element around a node, continuing from a shadow root or a frame's document. */
export const surroundingElement = (node: Node): Element | null => {
  if (isShadowRoot(node)) {
    return node.host;
  }
  const { parentNode } = node;
  const page = parentNode ?? node;
  if (isDocument(page)) {
    // The recorder's own page starts here, even when another page embeds it.
    return page === document ? null : (page.defaultView?.frameElement ?? null);
  }
  return parentElement(node);
};

export const eventNode = (event: Event): Node | undefined => {
  const [target] = event.composedPath();
  // SAFETY: nodeType identifies a Node from any realm. Windows do not have it.
  return target && "nodeType" in target ? (target as Node) : undefined;
};

export const frameDocument = (frame: HTMLIFrameElement) => {
  try {
    return frame.contentDocument;
  } catch {
    return null;
  }
};
