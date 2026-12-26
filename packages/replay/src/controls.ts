import { eventNode, isTag } from "./dom.js";
import type { Observer } from "./observer.js";
import { observeSetter } from "./patch.js";
import { isControl } from "./privacy.js";
import type { Control } from "./privacy.js";
import { IncrementalSource } from "./protocol.js";
import type { InputData } from "./protocol.js";

export interface InputSettings {
  /** Record every keystroke, or only committed changes. Defaults to all. */
  sampling?: "all" | "last";
  /** Mark events dispatched by the browser rather than by page code. */
  userTriggered?: boolean;
}

interface ControlState {
  text: string;
  isChecked: boolean;
}

/** Track control state across events and assignments without duplicates. */
export const createControls = (observer: Observer, settings: InputSettings) => {
  const known = new WeakMap<Control, ControlState>();
  const emit = (element: Control, state: ControlState, trusted: boolean) => {
    const last = known.get(element);
    if (last?.text === state.text && last.isChecked === state.isChecked) {
      return;
    }
    known.set(element, state);
    const id = observer.mirror.id(element);
    if (id === -1) {
      return;
    }
    const data: InputData = { ...state, id, source: IncrementalSource.Input };
    if (settings.userTriggered) {
      data.userTriggered = trusted;
    }
    observer.emit(data);
  };
  const read = (element: Control, trusted: boolean) => {
    if (
      observer.privacy.ignored(element) ||
      observer.privacy.blockedTree(element)
    ) {
      return;
    }
    const toggles =
      isTag(element, "input") && ["checkbox", "radio"].includes(element.type);
    const isChecked = toggles && element.checked;
    emit(
      element,
      { isChecked, text: observer.privacy.input(element.value, element) },
      trusted
    );
    if (!isChecked || element.type !== "radio" || !element.name) {
      return;
    }
    // The browser clears the other choices without dispatching events.
    const scope = element.getRootNode();
    if ("querySelectorAll" in scope) {
      // SAFETY: Documents and shadow roots both implement ParentNode.
      const peers = (scope as Document).querySelectorAll<HTMLInputElement>(
        `input[type="radio"][name="${CSS.escape(element.name)}"]`
      );
      for (const peer of peers) {
        if (peer !== element && peer.form === element.form) {
          read(peer, false);
        }
      }
    }
  };
  const change = observer.guard((event: Event) => {
    const node = eventNode(event);
    const control =
      node && isTag(node, "option") ? node.closest("select") : node;
    if (control && isControl(control)) {
      read(control, event.isTrusted);
    }
  });
  const isLast = settings.sampling === "last";
  const types = isLast ? ["change"] : ["input", "change"];
  /** The control that the visitor is still editing. */
  let edited: Control | undefined;
  const noteEdit = observer.guard((event: Event) => {
    const node = eventNode(event);
    if (event.isTrusted && node && isControl(node)) {
      edited = node;
    }
  });
  return {
    /** Report a value that the browser has not committed yet. */
    flush() {
      const control = edited;
      edited = undefined;
      if (control) {
        read(control, true);
      }
    },
    /** Listen on a document or shadow root. */
    observe(root: Document | ShadowRoot) {
      const stopChanges = observer.listen(root, types, change);
      const stopEdits = isLast && observer.listen(root, ["input"], noteEdit);
      return () => {
        stopChanges();
        if (stopEdits) {
          stopEdits();
        }
      };
    },
    /** Notice values assigned by scripts, which dispatch no events. */
    patch(view: Window & typeof globalThis) {
      const assigned = observer.guard((control: Control) =>
        read(control, false)
      );
      const stops = [
        observeSetter(view.HTMLInputElement.prototype, "value", assigned),
        observeSetter(view.HTMLInputElement.prototype, "checked", assigned),
        observeSetter(view.HTMLTextAreaElement.prototype, "value", assigned),
        observeSetter(view.HTMLSelectElement.prototype, "value", assigned),
        observeSetter(
          view.HTMLSelectElement.prototype,
          "selectedIndex",
          assigned
        ),
        observeSetter(
          view.HTMLOptionElement.prototype,
          "selected",
          observer.guard((option: HTMLOptionElement) => {
            const select = option.closest("select");
            if (select) {
              read(select, false);
            }
          })
        ),
      ];
      return () => {
        for (const stop of stops) {
          stop();
        }
      };
    },
  };
};
