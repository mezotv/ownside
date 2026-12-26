import { exposeGlobal } from "@ownside/core/client";

import { isElement, isForm, isFrame } from "./form-dom.js";

const deepest = 3;
type Tree = Document | ShadowRoot;

const documentOf = (frame: HTMLIFrameElement) => {
  try {
    return frame.contentDocument;
  } catch {
    return null;
  }
};
export { documentOf };

/** Find forms in the page, its open shadow roots and frames of the same site. */
export const treeTracker = (signal: AbortSignal) => {
  const shadows = new Set<ShadowRoot>();
  const searched = new WeakSet<Document>();
  const patched = new WeakSet<Element>();
  const listeners = new Set<(root: ShadowRoot) => void>();

  const add = (root: ShadowRoot) => {
    if (!signal.aborted && !shadows.has(root)) {
      shadows.add(root);
      for (const listener of listeners) {
        listener(root);
      }
    }
  };
  /** Notice shadow roots that scripts attach later. */
  const patch = (view: (Window & typeof globalThis) | null) => {
    if (!view || patched.has(view.Element.prototype)) {
      return;
    }
    const { prototype } = view.Element;
    patched.add(prototype);
    const { attachShadow: original } = prototype;
    const { attachShadow } = {
      attachShadow(this: Element, init: ShadowRootInit) {
        const root = original.call(this, init);
        if (init.mode === "open") {
          add(root);
        }
        return root;
      },
    };
    const undo = exposeGlobal(prototype, "attachShadow", attachShadow);
    signal.addEventListener("abort", undo, { once: true });
  };
  const search = (node: Element | Tree) => {
    const elements = [...node.querySelectorAll("*")];
    if (isElement(node)) {
      elements.push(node);
    }
    for (const { shadowRoot } of elements) {
      if (shadowRoot) {
        add(shadowRoot);
        search(shadowRoot);
      }
    }
  };
  const treesOf = (document: Document): Tree[] => {
    if (!searched.has(document)) {
      searched.add(document);
      patch(document.defaultView);
      search(document);
    }
    return [
      document,
      ...[...shadows].filter(
        (root) => root.host.isConnected && root.ownerDocument === document
      ),
    ];
  };
  const formsOf = (document: Document) =>
    treesOf(document).flatMap((tree) =>
      [...tree.querySelectorAll("form")].filter(isForm)
    );
  const framesOf = (document: Document) =>
    treesOf(document).flatMap((tree) =>
      [...tree.querySelectorAll("iframe")].filter(isFrame)
    );
  /** All frames of the page, and the documents that can be read. */
  const walk = () => {
    const documents = [document];
    const frames: HTMLIFrameElement[] = [];
    let level = [document];
    for (let depth = 1; depth <= deepest; depth += 1) {
      const found = level.flatMap(framesOf);
      frames.push(...found);
      level = found
        .map(documentOf)
        .filter((inner) => inner !== null)
        .filter((inner) => !documents.includes(inner));
      if (depth < deepest) {
        documents.push(...level);
      }
    }
    return { documents, frames };
  };
  return {
    documents: () => walk().documents,
    formsOf,
    /** The frame that sent a message. */
    frameWith: (source: MessageEventSource | null) =>
      source
        ? walk().frames.find(({ contentWindow }) => contentWindow === source)
        : undefined,
    frames: () => walk().frames,
    listen(listener: (root: ShadowRoot) => void) {
      listeners.add(listener);
      for (const root of shadows) {
        listener(root);
      }
    },
    search,
    treesOf,
  };
};
export type TreeTracker = ReturnType<typeof treeTracker>;
