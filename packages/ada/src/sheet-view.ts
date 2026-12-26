import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";
import { rememberFocus, trapFocus } from "@ownside/widget/focus";

import { createSlot, setAttribute } from "./ui.js";
import type { Ui } from "./ui.js";

export interface Sheet {
  build: () => Child[];
  className?: string | undefined;
  /** Leave out when the visitor has to use one of the buttons. */
  dismiss?: (() => void) | undefined;
  /** Changes when another sheet takes the place of this one. */
  key: string;
  /** Only the keyboard and the buttons close it. */
  keepsShade?: boolean | undefined;
  label: string;
  role?: "alertdialog" | undefined;
  /** Changes when the content has to be built again. */
  signature: string;
}

/** One panel that rises over the lower part of the chat. */
export const createSheets = (ui: Ui, focusField: () => void) => {
  const { root, scope, text } = ui;
  let current: Sheet | undefined;
  let restore: (() => void) | undefined;
  let removeParts: (() => void) | undefined;
  let show: ReturnType<typeof createSlot> | undefined;
  let node: HTMLElement | undefined;

  const hasButton = ({ dismiss, keepsShade }: Sheet) =>
    dismiss !== undefined && !keepsShade;
  const mount = (sheet: Sheet) => {
    const panel = element("div", {
      "aria-modal": "true",
      role: sheet.role ?? "dialog",
      tabindex: -1,
    });
    const shade = hasButton(sheet)
      ? element("button", {
          "aria-label": text("DISMISS"),
          class: "shade",
          tabindex: -1,
          type: "button",
        })
      : element("div", { class: "shade" });
    if (!sheet.keepsShade) {
      shade.addEventListener("click", () => current?.dismiss?.());
    }
    const release = trapFocus(panel);
    panel.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        current?.dismiss?.();
      }
    });
    root.append(shade, panel);
    show = createSlot(panel);
    node = panel;
    removeParts = () => {
      release();
      shade.remove();
      panel.remove();
      node = undefined;
    };
  };
  scope.add(() => removeParts?.());

  return {
    get open() {
      return current !== undefined;
    },
    update(sheet: Sheet | undefined) {
      if (!sheet) {
        if (current) {
          const closed = current.key;
          current = undefined;
          removeParts?.();
          const back = restore;
          restore = undefined;
          back?.();
          // The button that opened the list of files is gone when one file is left.
          if (closed === "files" && !root.activeElement) {
            focusField();
          }
        }
        return;
      }
      ui.tooltip.hide();
      const isNew = current?.key !== sheet.key;
      const hadButton = current !== undefined && hasButton(current);
      restore ??= rememberFocus();
      const isMounted = node !== undefined;
      if (isMounted && isNew && hadButton !== hasButton(sheet)) {
        removeParts?.();
      }
      current = sheet;
      if (!node) {
        mount(sheet);
      }
      if (!node || !show) {
        return;
      }
      setAttribute(node, "aria-label", sheet.label);
      setAttribute(node, "class", `sheet ${sheet.className ?? ""}`);
      show(`${sheet.key} ${sheet.signature}`, sheet.build);
      if (isNew) {
        node.scrollTop = 0;
        node.focus({ preventScroll: true });
      }
    },
  };
};
