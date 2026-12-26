import { wrapMethod } from "@ownside/replay/patch";

import { Fault, Kind } from "./codes.js";
import { isFailure } from "./context.js";
import type { Context } from "./context.js";
import { isDocument } from "./nodes.js";
import type { Tree } from "./tree.js";
import { shortId } from "./visitor.js";

type View = Window & typeof globalThis;
const Operation = { Create: 0, Replace: 1, ReplaceSync: 2, Set: 3 } as const;

export const readSheet = (sheet: CSSStyleSheet | null, context: Context) => {
  try {
    return Array.from(sheet?.cssRules ?? [], (rule) => rule.cssText).join("");
  } catch (error) {
    if (isFailure(error)) {
      context.fault(Fault.Styles, 1, { name: error.name });
    }
    return "";
  }
};

/** Record constructed stylesheets and the documents that adopt them. */
export const createSheets = (context: Context, tree: Tree) => {
  const { clock, emit, settings, signal } = context;
  const names = new WeakMap<CSSStyleSheet, string>();
  const adopted = new Map<number, string[]>();
  const roots = new Map<Document | ShadowRoot, number>();
  const patched = new WeakSet<View>();
  const report = (
    time: number,
    name: string,
    operation: number,
    rules?: string
  ) => emit([time, Kind.Sheet, name, operation, rules], false);

  const observe = (sheet: CSSStyleSheet, operation: number, text: string) => {
    const name = names.get(sheet);
    if (name !== undefined) {
      report(clock(), name, operation, text);
    }
  };

  const patch = (view: View | null | undefined) => {
    if ((settings.lean && settings.lite) || !view || patched.has(view)) {
      return;
    }
    patched.add(view);
    const { prototype } = view.CSSStyleSheet;
    const restore = [
      wrapMethod(
        prototype,
        "replace",
        (original) =>
          function replace(this: CSSStyleSheet, text: string) {
            observe(this, Operation.Replace, text);
            return original.call(this, text);
          }
      ),
      wrapMethod(
        prototype,
        "replaceSync",
        (original) =>
          function replaceSync(this: CSSStyleSheet, text: string) {
            observe(this, Operation.ReplaceSync, text);
            return original.call(this, text);
          }
      ),
    ];
    signal.addEventListener("abort", () => {
      for (const undo of restore) {
        undo();
      }
    });
  };

  const inspect = (root: Document | ShadowRoot, time = clock()) => {
    const sheets = root.adoptedStyleSheets;
    if ((settings.lean && settings.lite) || !sheets) {
      return;
    }
    const id = tree.assign(root);
    if (!roots.has(root)) {
      roots.set(root, time);
      if (isDocument(root)) {
        patch(root.defaultView);
      }
    }
    const current = sheets.map((sheet) => {
      const existing = names.get(sheet);
      if (existing !== undefined) {
        return existing;
      }
      const name = shortId();
      names.set(sheet, name);
      report(time, name, Operation.Create);
      report(time, name, Operation.ReplaceSync, readSheet(sheet, context));
      return name;
    });
    if (current.join(",") !== (adopted.get(id) ?? []).join(",")) {
      adopted.set(id, current);
      roots.set(root, time);
      emit([
        time,
        Kind.SheetAdoption,
        root === document ? -1 : id,
        Operation.Set,
        current,
      ]);
    }
  };
  return {
    inspect,
    /** Assigning adoptedStyleSheets raises no event, so check before each upload. */
    inspectAll() {
      for (const [root, time] of roots) {
        inspect(root, time);
      }
    },
    patch,
  };
};
export type Sheets = ReturnType<typeof createSheets>;
