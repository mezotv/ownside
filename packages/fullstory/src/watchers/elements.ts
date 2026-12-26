import { eventNode, isElement, isShadowRoot } from "@ownside/replay/dom";

import { afterCall } from "../hooks.js";
import { kinds } from "../kinds.js";
import type { CreateWatcher } from "../scope.js";
import { onTrusted } from "./targets.js";

const features = { dialogs: 13, popovers: 18 } as const;

const matches = (element: Element, selector: string) => {
  try {
    return element.matches(selector);
  } catch {
    return false;
  }
};

export const watchDialogElements: CreateWatcher = (scope) => {
  const { record, tree, view } = scope;
  record(kinds.features, [features.dialogs, true]);
  for (const name of ["show", "showModal", "close"] as const) {
    afterCall(scope, view.HTMLDialogElement.prototype, name, (dialog) => {
      const id = tree.id(dialog);
      if (id) {
        record(kinds.dialog, [id, name !== "close", name === "showModal"]);
      }
    });
  }
  return {
    onAdd({ id, node }) {
      if (
        isElement(node) &&
        node.localName === "dialog" &&
        node.hasAttribute("open")
      ) {
        record(kinds.dialog, [id, true, matches(node, "dialog:modal")]);
      }
    },
  };
};

export const watchPopovers: CreateWatcher = (scope) => {
  const { record, tree, view } = scope;
  const supported = "showPopover" in view.HTMLElement.prototype;
  const shown = new Set<number>();
  const show = (id: number) => {
    if (!shown.has(id)) {
      shown.add(id);
      record(kinds.popover, [id, true]);
    }
  };
  const onToggle = (event: Event) => {
    const node = eventNode(event);
    const id = tree.id(node);
    if (!node || !isElement(node) || !id || !node.hasAttribute("popover")) {
      return;
    }
    // SAFETY: Only a check. Other events do not have this field.
    if ((event as Event & { newState?: string }).newState === "open") {
      show(id);
    } else {
      shown.delete(id);
      record(kinds.popover, [id, false]);
    }
  };
  record(kinds.features, [features.popovers, supported]);
  if (!supported) {
    return;
  }
  onTrusted(scope, view, ["toggle"], onToggle);
  return {
    onAdd({ id, node }) {
      if (isShadowRoot(node)) {
        onTrusted(scope, node, ["toggle"], onToggle);
      } else if (
        isElement(node) &&
        node.hasAttribute("popover") &&
        matches(node, ":popover-open")
      ) {
        show(id);
      }
    },
    onRemove({ id }) {
      shown.delete(id);
    },
  };
};

export const watchFullscreen: CreateWatcher = (scope) => {
  const { record, tree, view } = scope;
  let last: number | undefined;
  onTrusted(scope, view.document, ["fullscreenchange"], () => {
    const { fullscreenElement } = view.document;
    const id = fullscreenElement ? tree.id(fullscreenElement) : last;
    record(kinds.fullscreen, [id, Boolean(fullscreenElement)]);
    last = fullscreenElement ? id : undefined;
  });
  onTrusted(scope, view.document, ["fullscreenerror"], () =>
    record(kinds.fullscreenError, [])
  );
};

/** Players that already play, and names of custom elements once they are defined. */
export const watchStates: CreateWatcher = ({ record, signal, view }) => {
  const names = new Set<string>();
  const waitFor = async (name: string) => {
    try {
      await view.customElements.whenDefined(name);
    } catch {
      return;
    }
    if (!signal.aborted) {
      record(kinds.definedElement, [name]);
    }
  };
  return {
    onAdd({ id, node }) {
      if (!isElement(node)) {
        return;
      }
      const name = node.localName;
      if (name === "video" || name === "audio") {
        // SAFETY: Both names belong to media elements.
        if (!(node as HTMLMediaElement).paused) {
          record(kinds.play, [id]);
        }
      } else if (name.includes("-") && !names.has(name)) {
        names.add(name);
        void waitFor(name);
      }
    },
  };
};
