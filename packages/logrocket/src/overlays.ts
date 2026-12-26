import {
  eventNode,
  isDocument,
  isShadowRoot,
  isTag,
} from "@ownside/replay/dom";
import { wrapMethod } from "@ownside/replay/patch";

import { isElement, matchesSelector } from "./dom.js";
import { listen } from "./listen.js";
import type { Mirror } from "./mirror.js";
import type { Sink } from "./sink.js";

interface OverlayOptions {
  mirror: Mirror;
  signal: AbortSignal;
  sink: Sink;
}
type Root = Document | ShadowRoot;
type Container = Document | DocumentFragment | Element;

const isContainer = (node: Node): node is Container =>
  isElement(node) || isDocument(node) || isShadowRoot(node);
const matches = (element: Element, selector: string) => {
  try {
    return matchesSelector(element, selector);
  } catch {
    return false;
  }
};
const dialogKind = (dialog: HTMLDialogElement) =>
  matches(dialog, ":modal") ? "DIALOG_OPEN_MODAL" : "DIALOG_OPEN_MODELESS";

/** Record when dialogs open and close, however the page does that. */
export const createDialogs = ({ mirror, signal, sink }: OverlayOptions) => {
  const open = new Set<number>();
  const known = new WeakSet<Root>();
  const close = (dialog: HTMLDialogElement) => {
    const nodeId = mirror.idOf(dialog);
    if (nodeId && open.delete(nodeId)) {
      sink.add("browser.TriggerDialogElement", () => ({
        nodeId,
        type: "DIALOG_CLOSE",
      }));
    }
  };
  const show = (
    dialog: HTMLDialogElement,
    type: ReturnType<typeof dialogKind>
  ) => {
    const nodeId = mirror.idOf(dialog);
    if (!nodeId || open.has(nodeId)) {
      return;
    }
    open.add(nodeId);
    sink.add("browser.TriggerDialogElement", () => ({ nodeId, type }));
    dialog.addEventListener("close", () => close(dialog), {
      once: true,
      signal,
    });
  };
  const observer = new MutationObserver((records) => {
    for (const { target } of records) {
      if (isTag(target, "dialog")) {
        if (target.open) {
          show(target, dialogKind(target));
        } else {
          close(target);
        }
      }
    }
  });
  const find = (container: Node) => {
    if (!isContainer(container)) {
      return;
    }
    for (const dialog of [
      ...(isTag(container, "dialog") ? [container] : []),
      ...container.querySelectorAll("dialog"),
    ]) {
      if (dialog.open) {
        show(dialog, dialogKind(dialog));
      }
    }
  };
  const follow = (root: Root) => {
    if (!known.has(root)) {
      known.add(root);
      observer.observe(root, {
        attributeFilter: ["open"],
        attributes: true,
        subtree: true,
      });
    }
    find(root);
  };
  return {
    /** Report dialogs that were added while they were open. */
    find,
    follow,
    start() {
      const stops = [
        wrapMethod(
          HTMLDialogElement.prototype,
          "showModal",
          (original) =>
            function showModal(this: HTMLDialogElement) {
              original.call(this);
              show(this, "DIALOG_OPEN_MODAL");
            }
        ),
        wrapMethod(
          HTMLDialogElement.prototype,
          "show",
          (original) =>
            function showDialog(this: HTMLDialogElement) {
              original.call(this);
              show(this, "DIALOG_OPEN_MODELESS");
            }
        ),
      ];
      signal.addEventListener(
        "abort",
        () => {
          observer.disconnect();
          for (const stop of stops) {
            stop();
          }
        },
        { once: true }
      );
      follow(document);
    },
  };
};

/** Record when popovers open and close. */
export const createPopovers = ({ mirror, signal, sink }: OverlayOptions) => {
  const isSupported = "showPopover" in HTMLElement.prototype;
  const open = new Set<number>();
  const known = new WeakSet<Root>();
  const report = (element: Element, isOpen: boolean) => {
    const nodeId = mirror.idOf(element);
    if (nodeId === undefined || open.has(nodeId) === isOpen) {
      return;
    }
    if (isOpen) {
      open.add(nodeId);
    } else {
      open.delete(nodeId);
    }
    sink.add("browser.TriggerPopoverElement", () => ({
      nodeId,
      type: isOpen ? "POPOVER_OPEN" : "POPOVER_CLOSE",
    }));
  };
  const find = (container: Node) => {
    if (!isSupported || !isContainer(container)) {
      return;
    }
    const selector = "[popover]:popover-open";
    for (const element of [
      ...(isElement(container) && matches(container, selector)
        ? [container]
        : []),
      ...container.querySelectorAll(selector),
    ]) {
      report(element, true);
    }
  };
  const follow = (root: Root) => {
    if (isSupported && !known.has(root)) {
      known.add(root);
      listen(root, "toggle", signal, (event) => {
        const target = eventNode(event);
        if (target && isElement(target) && target.hasAttribute("popover")) {
          report(target, "newState" in event && event.newState === "open");
        }
      });
    }
    find(root);
  };
  return { find, follow, start: () => follow(document) };
};
