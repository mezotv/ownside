import type { Fields } from "@ownside/core/values";
import { frameDocument, isElement } from "@ownside/replay/dom";
import { wrapMethod } from "@ownside/replay/patch";

import type { Root } from "./describe.js";
import { observeInteractions } from "./interactions.js";
import type { Interaction } from "./interactions.js";
import { describeChanges, hasChanges } from "./mutations.js";
import type { Changes } from "./mutations.js";
import type { FrameWindow } from "./rules.js";
import { createTree } from "./tree.js";

export interface ScopeOptions {
  onChanges: (changes: Changes) => void;
  onEmpty: (name: string) => void;
  onInteraction: (interaction: Interaction) => void;
  recordingId: () => string;
  scrambled: boolean;
  signal: AbortSignal;
}

const everything = {
  attributeOldValue: true,
  attributes: true,
  characterData: true,
  childList: true,
  subtree: true,
};

/**
 * The page, its shadow roots and its same-origin frames are recorded side by side.
 * Changes and actions inside a root or a frame carry the ID of the host element.
 */
export const createScopes = ({
  onChanges,
  onEmpty,
  onInteraction,
  recordingId,
  scrambled,
  signal,
}: ScopeOptions) => {
  const ids = new WeakMap<Node, number>();
  const owners = new WeakMap<CSSStyleSheet, Fields[]>();
  const inner = new Map<Element, AbortController>();
  /** Pages cannot reach a closed root through its host, so remember them. */
  const roots = new WeakMap<Element, ShadowRoot>();
  const known = new Set<HTMLIFrameElement>();
  let frames: HTMLIFrameElement[] = [];
  let acting: AbortController | undefined;
  let changing: AbortController | undefined;

  const treeOf = (root: Root) =>
    createTree(root, {
      ids,
      onFrame(frame) {
        if (!known.has(frame)) {
          known.add(frame);
          frames.push(frame);
        }
      },
      scrambled,
    });
  const main = treeOf(document);
  const registerSheets = (root: Root, name: number | string) => {
    for (const [sheetIndex, sheet] of root.adoptedStyleSheets.entries()) {
      const users = owners.get(sheet) ?? [];
      if (!users.some((owner) => owner.rn === name)) {
        owners.set(sheet, [...users, { rn: name, sheetIndex }]);
      }
    }
  };
  const rootOf = (element: Element) => element.shadowRoot ?? roots.get(element);
  const isCovered = (element: Element) =>
    inner.has(element) && rootOf(element) !== undefined;
  const watchInteractions = (
    root: Root,
    life: AbortSignal,
    adapt: (interaction: Interaction) => Interaction = (same) => same
  ) =>
    observeInteractions({
      idOf: (node) => ids.get(node),
      isCovered,
      onEmpty,
      onInteraction: (interaction) => onInteraction(adapt(interaction)),
      recordingId,
      root,
      scrambled,
      sheets: (sheet) => owners.get(sheet) ?? [],
      signal: life,
    });

  const leave = () => {
    for (const controller of inner.values()) {
      controller.abort();
    }
    inner.clear();
  };
  const release = (element: Element) => {
    for (const [host, controller] of inner) {
      if (host === element || (element.contains(host) && !host.isConnected)) {
        controller.abort();
        inner.delete(host);
      }
    }
  };
  const follow = {
    enter(start: Element) {
      for (const element of [start, ...start.querySelectorAll("*")]) {
        const root = rootOf(element);
        if (root) {
          follow.mount(element, root, false);
        }
      }
    },
    enterFrame(frame: HTMLIFrameElement) {
      const page = frameDocument(frame);
      if (!page || !frame.isConnected) {
        return;
      }
      const isWaiting =
        page.readyState === "loading" ||
        (page.URL === "about:blank" &&
          (frame.hasAttribute("srcdoc") ||
            (frame.hasAttribute("src") && frame.src !== "about:blank")));
      if (isWaiting) {
        frame.addEventListener("load", () => follow.enterFrame(frame), {
          once: true,
          signal,
        });
      } else {
        follow.mount(frame, page, true);
      }
    },
    enterFrames() {
      const found = frames;
      frames = [];
      for (const frame of found) {
        follow.enterFrame(frame);
      }
    },
    /** Send the content of a shadow root or a frame and follow it. */
    mount(host: Element, root: Root, isFrame: boolean) {
      if (inner.has(host) || signal.aborted) {
        return;
      }
      const controller = new AbortController();
      inner.set(host, controller);
      const life = AbortSignal.any([controller.signal, signal]);
      const name = ids.get(host) ?? main.identify(host);
      const tree = treeOf(root);
      const rootId = isFrame ? undefined : tree.identify(root);
      registerSheets(root, name);
      onChanges({
        a: [],
        c: [
          {
            m: "mount",
            n: tree.whole().children,
            t: "a",
            ...(rootId !== undefined && { rootId }),
          },
        ],
        rn: name,
        t: [],
      });
      follow.watchChanges(root, tree, life, name);
      watchInteractions(root, life, (interaction) => ({
        ...interaction,
        event:
          isFrame && interaction.event
            ? { type: interaction.event.type }
            : interaction.event,
        payload: { ...interaction.payload, rn: name },
      }));
      if (isFrame && "body" in root) {
        if (root.defaultView) {
          follow.watchShadows(root.defaultView, life);
        }
        if (root.body) {
          follow.enter(root.body);
        }
      } else {
        for (const child of root.children) {
          follow.enter(child);
        }
      }
      follow.enterFrames();
    },
    watchChanges(
      root: Root,
      tree: ReturnType<typeof createTree>,
      life: AbortSignal,
      host?: number
    ) {
      const observer = new MutationObserver((records) => {
        const changes = describeChanges(tree, records);
        if (hasChanges(changes)) {
          onChanges(host === undefined ? changes : { ...changes, rn: host });
        }
        for (const { addedNodes, removedNodes } of records) {
          for (const node of addedNodes) {
            if (isElement(node) && node.isConnected) {
              follow.enter(node);
            }
          }
          for (const node of removedNodes) {
            if (isElement(node) && !node.isConnected) {
              release(node);
            }
          }
        }
        follow.enterFrames();
      });
      observer.observe(root, everything);
      life.addEventListener("abort", () => observer.disconnect(), {
        once: true,
      });
    },
    /** Follow a root before the page fills it, as the page may never show it again. */
    watchShadows(view: FrameWindow, life: AbortSignal) {
      const restore = wrapMethod(
        view.Element.prototype,
        "attachShadow",
        (original) =>
          function attachShadow(this: Element, init) {
            const root = original.call(this, init);
            roots.set(this, root);
            if (changing && !life.aborted) {
              follow.mount(this, root, false);
            }
            return root;
          }
      );
      life.addEventListener("abort", restore, { once: true });
    },
  };
  signal.addEventListener("abort", () => inner.clear(), { once: true });
  follow.watchShadows(window, signal);

  return {
    main,
    /** Follow the page after its tree was taken. */
    start() {
      changing = new AbortController();
      registerSheets(document, "doc");
      if (!acting) {
        acting = new AbortController();
        watchInteractions(document, AbortSignal.any([acting.signal, signal]));
      }
      // A new recording starts without the frames and roots of the one before.
      leave();
      frames = [...known].filter((frame) => frame.isConnected);
      follow.enter(document.documentElement);
      follow.enterFrames();
      follow.watchChanges(
        document,
        main,
        AbortSignal.any([changing.signal, signal])
      );
    },
    stop() {
      changing?.abort();
      acting?.abort();
      acting = undefined;
      leave();
    },
    stopChanges() {
      changing?.abort();
      changing = undefined;
    },
  };
};
export type Scopes = ReturnType<typeof createScopes>;
