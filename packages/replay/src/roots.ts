import { frameDocument, isElement, isTag } from "./dom.js";
import type { Observer } from "./observer.js";
import { wrapMethod } from "./patch.js";

type View = Window & typeof globalThis;
type Stop = () => void;

export interface RootHooks {
  /** Start observing a document, its window and its tree. */
  onDocument: (page: Document, view: View) => Stop[];
  onShadow: (root: ShadowRoot) => Stop[];
  /** Record a frame document after its first or a later load. */
  onFrame: (frame: HTMLIFrameElement, inner: Document) => void;
  /** Record a stylesheet that finished loading after it was serialized. */
  onStylesheet: (link: HTMLLinkElement) => void;
}

const stopAll = (stops: Iterable<Stop>) => {
  for (const stop of stops) {
    stop();
  }
};

/** Follow the documents and shadow trees that make up one recording. */
export const createRoots = (observer: Observer, hooks: RootHooks) => {
  const documents = new Map<Document, Stop>();
  const shadows = new Map<ShadowRoot, Stop>();
  const frames = new Map<HTMLIFrameElement, { inspect: Stop; stop: Stop }>();
  const links = new Map<HTMLLinkElement, Stop>();

  const addShadow = (root: ShadowRoot) => {
    if (!shadows.has(root)) {
      const stops = hooks.onShadow(root);
      shadows.set(root, () => stopAll(stops));
    }
  };

  const addDocument = (page: Document) => {
    const view = page.defaultView;
    if (documents.has(page) || !view) {
      return;
    }
    const stops = hooks.onDocument(page, view);
    stops.push(
      wrapMethod(
        view.Element.prototype,
        "attachShadow",
        (original) =>
          function attachShadow(this: Element, init) {
            const root = original.call(this, init);
            if (init.mode === "open" && observer.mirror.has(this)) {
              observer.guard(addShadow)(root);
            }
            return root;
          }
      )
    );
    documents.set(page, () => stopAll(stops));
  };

  const release = (node: Node) => {
    if (isTag(node, "iframe")) {
      frames.get(node)?.stop();
      frames.delete(node);
    } else if (isTag(node, "link")) {
      links.get(node)?.();
      links.delete(node);
    }
    if (isElement(node) && node.shadowRoot) {
      release(node.shadowRoot);
      shadows.get(node.shadowRoot)?.();
      shadows.delete(node.shadowRoot);
    }
    for (const child of node.childNodes) {
      release(child);
    }
  };

  const addFrame = (frame: HTMLIFrameElement) => {
    if (observer.privacy.blockedTree(frame)) {
      return;
    }
    const known = frames.get(frame);
    if (known) {
      // The frame can have loaded another document while it was blocked.
      known.inspect();
      return;
    }
    let current: Document | null = null;
    /** Stop following the last document and every root inside it. */
    const leave = () => {
      if (current) {
        release(current);
        documents.get(current)?.();
        documents.delete(current);
      }
    };
    const inspect = observer.guard((loaded: boolean) => {
      const inner = frameDocument(frame);
      if (
        !inner ||
        inner === current ||
        !frame.isConnected ||
        observer.privacy.blockedTree(frame)
      ) {
        return;
      }
      // A frame shows a temporary blank document until its address loads.
      const address = frame.getAttribute("src") ?? "";
      const temporary =
        !loaded &&
        inner.location.href === "about:blank" &&
        (frame.hasAttribute("srcdoc") ||
          (address !== "" && address !== "about:blank"));
      if (temporary || inner.readyState !== "complete") {
        return;
      }
      if (current) {
        leave();
        observer.mirror.forget(current);
      }
      current = inner;
      hooks.onFrame(frame, inner);
      addDocument(inner);
    });
    const stopLoad = observer.listen(frame, ["load"], () => inspect(true));
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The frame's own element has to be recorded before its document.
    const inspectLater = () => {
      clearTimeout(timer);
      timer = setTimeout(() => inspect(false), 0);
    };
    inspectLater();
    frames.set(frame, {
      inspect: inspectLater,
      stop() {
        clearTimeout(timer);
        stopLoad();
        leave();
      },
    });
  };

  const addLink = (link: HTMLLinkElement) => {
    if (links.has(link) || !link.relList.contains("stylesheet")) {
      return;
    }
    const load = observer.guard(() => hooks.onStylesheet(link));
    links.set(link, observer.listen(link, ["load"], load));
  };

  return {
    addDocument,
    /** Start following whatever an element contains outside its child list. */
    discover(element: Element) {
      if (observer.privacy.blocked(element)) {
        return;
      }
      if (element.shadowRoot) {
        addShadow(element.shadowRoot);
      }
      if (isTag(element, "iframe")) {
        addFrame(element);
      } else if (isTag(element, "link")) {
        addLink(element);
      }
    },
    documents: () => documents.keys(),
    release,
    shadows: () => shadows.keys(),
    stop() {
      stopAll([...frames.values()].map(({ stop }) => stop));
      stopAll(documents.values());
      stopAll(shadows.values());
      stopAll(links.values());
      frames.clear();
      documents.clear();
      shadows.clear();
      links.clear();
    },
  };
};
