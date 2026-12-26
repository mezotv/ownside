import type { Fields } from "@ownside/core/values";
import { wrapMethod } from "@ownside/replay/patch";

export type FrameWindow = Window & typeof globalThis;
/** Where the page uses style sheets that no element owns. */
export type SheetOwners = (sheet: CSSStyleSheet) => Fields[];

export interface RuleOptions {
  emit: (name: string, letter: string, payload: Fields) => void;
  idOf: (node: Node) => number | undefined;
  sheets: SheetOwners;
}

/** Observe style rules and dialogs that scripts change without touching the tree. */
export const observeRules = (
  signal: AbortSignal,
  view: FrameWindow,
  { emit, idOf, sheets }: RuleOptions
) => {
  const locate = (sheet: CSSStyleSheet): Fields | undefined => {
    if (sheet.ownerNode) {
      return { f: { i: idOf(sheet.ownerNode) } };
    }
    const owners = sheets(sheet);
    return owners.length > 0 ? { cs: true, rn: owners } : undefined;
  };
  const undo: (() => void)[] = [];
  const sheetHost = view.CSSStyleSheet.prototype;
  undo.push(
    wrapMethod(
      sheetHost,
      "insertRule",
      (original) =>
        function insertRule(this: CSSStyleSheet, rule: string, index?: number) {
          const added = original.call(this, rule, index);
          const where = locate(this);
          if (where) {
            emit("insert-rule", "si", { ...where, i: index, s: rule });
          }
          return added;
        }
    ),
    wrapMethod(
      sheetHost,
      "deleteRule",
      (original) =>
        function deleteRule(this: CSSStyleSheet, index: number) {
          original.call(this, index);
          const where = locate(this);
          if (where) {
            emit("delete-rule", "sd", { ...where, i: index });
          }
        }
    )
  );
  // Frames cannot open a dialog above the whole page.
  if (view === view.top && "HTMLDialogElement" in view) {
    const dialogHost = view.HTMLDialogElement.prototype;
    const report = (dialog: HTMLDialogElement, method: string) => {
      const id = idOf(dialog);
      if (id !== undefined) {
        emit("dialog-method", "dg", { dm: method, ni: id });
      }
    };
    undo.push(
      wrapMethod(
        dialogHost,
        "showModal",
        (original) =>
          function showModal(this: HTMLDialogElement) {
            original.call(this);
            report(this, "showModal");
          }
      ),
      wrapMethod(
        dialogHost,
        "show",
        (original) =>
          function show(this: HTMLDialogElement) {
            original.call(this);
            report(this, "show");
          }
      ),
      wrapMethod(
        dialogHost,
        "close",
        (original) =>
          function close(this: HTMLDialogElement, value?: string) {
            original.call(this, value);
            report(this, "close");
          }
      )
    );
  }
  signal.addEventListener(
    "abort",
    () => {
      for (const restore of undo.toReversed()) {
        restore();
      }
    },
    { once: true }
  );
};
