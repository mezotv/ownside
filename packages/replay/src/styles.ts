import { absoluteCss, rulePath, sheetRules } from "./css.js";
import type { SheetIds } from "./css.js";
import type { Observer } from "./observer.js";
import { observeSetter, wrapMethod } from "./patch.js";
import { IncrementalSource } from "./protocol.js";
import type {
  AdoptedStyleSheetData,
  StyleDeclarationData,
  StyleSheetRuleData,
} from "./protocol.js";

type View = Window & typeof globalThis;

/** Describe the constructed sheets attached to a document or shadow root. */
export const describeAdopted = (
  root: Document | ShadowRoot,
  observer: Observer,
  sheets: SheetIds
): AdoptedStyleSheetData | undefined => {
  const id = observer.mirror.id("host" in root ? root.host : root);
  // Leave the sheets unassigned, so that a root in view still describes them.
  if (id === -1 || observer.privacy.blockedTree(root)) {
    return;
  }
  const styles: NonNullable<AdoptedStyleSheetData["styles"]> = [];
  const base = "host" in root ? root.host.ownerDocument.baseURI : root.baseURI;
  const styleIds = root.adoptedStyleSheets.map((sheet) => {
    const fresh = !sheets.has(sheet);
    const styleId = sheets.assign(sheet);
    if (fresh) {
      styles.push({ rules: sheetRules(sheet, base), styleId });
    }
    return styleId;
  });
  const data: AdoptedStyleSheetData = {
    id,
    source: IncrementalSource.AdoptedStyleSheet,
    styleIds,
  };
  if (styles.length) {
    data.styles = styles;
  }
  return data;
};

/** Observe stylesheet APIs, which change styles without DOM mutations. */
export const observeStyles = (
  view: View,
  observer: Observer,
  sheets: SheetIds,
  roots: () => Iterable<Document | ShadowRoot>
) => {
  /** Whether a root that the recording can show uses a constructed sheet. */
  const isShown = (sheet: CSSStyleSheet) => {
    for (const root of roots()) {
      if (
        root.adoptedStyleSheets.includes(sheet) &&
        !observer.privacy.blockedTree(root)
      ) {
        return true;
      }
    }
    return false;
  };
  const locate = (sheet: CSSStyleSheet | null) => {
    if (!sheet) {
      return;
    }
    const { ownerNode } = sheet;
    const id = observer.mirror.id(ownerNode);
    if (ownerNode && id !== -1) {
      return observer.privacy.blockedTree(ownerNode) ? undefined : { id };
    }
    const styleId = sheets.get(sheet);
    if (styleId === undefined) {
      return;
    }
    if (!isShown(sheet)) {
      sheets.forget(sheet);
      return;
    }
    return { styleId };
  };
  const report = observer.guard(
    (
      sheet: CSSStyleSheet | null,
      change: Pick<
        StyleSheetRuleData,
        "adds" | "removes" | "replace" | "replaceSync"
      >
    ) => {
      const target = locate(sheet);
      if (target) {
        observer.emit({
          ...target,
          ...change,
          source: IncrementalSource.StyleSheetRule,
        });
      }
    }
  );
  const declare = observer.guard(
    (
      style: CSSStyleDeclaration,
      change: Pick<StyleDeclarationData, "set" | "remove">
    ) => {
      const rule = style.parentRule;
      const target = rule && locate(rule.parentStyleSheet);
      const index = rule && rulePath(rule);
      if (target && index) {
        observer.emit({
          ...target,
          ...change,
          index,
          source: IncrementalSource.StyleDeclaration,
        });
      }
    }
  );
  const css = (text: string, owner?: CSSStyleSheet | null) =>
    absoluteCss(text, owner?.href ?? view.document.baseURI);
  const sheet = view.CSSStyleSheet.prototype;
  const group = view.CSSGroupingRule.prototype;
  const declaration = view.CSSStyleDeclaration.prototype;
  const adopted = observer.guard((root: Document | ShadowRoot) => {
    const data = describeAdopted(root, observer, sheets);
    if (data) {
      observer.emit(data);
    }
  });
  const stops = [
    wrapMethod(
      sheet,
      "insertRule",
      (original) =>
        function insertRule(this: CSSStyleSheet, rule, index) {
          const position = original.call(this, rule, index);
          report(this, { adds: [{ index: position, rule: css(rule, this) }] });
          return position;
        }
    ),
    wrapMethod(
      sheet,
      "deleteRule",
      (original) =>
        function deleteRule(this: CSSStyleSheet, index) {
          original.call(this, index);
          report(this, { removes: [{ index }] });
        }
    ),
    wrapMethod(
      sheet,
      "replaceSync",
      (original) =>
        function replaceSync(this: CSSStyleSheet, text) {
          original.call(this, text);
          report(this, { replaceSync: css(text) });
        }
    ),
    wrapMethod(
      sheet,
      "replace",
      (original) =>
        async function replace(this: CSSStyleSheet, text) {
          const result = await original.call(this, text);
          report(this, { replace: css(text) });
          return result;
        }
    ),
    wrapMethod(
      group,
      "insertRule",
      (original) =>
        function insertRule(this: CSSGroupingRule, rule, index) {
          const position = original.call(this, rule, index);
          const path = rulePath(this);
          if (path) {
            const owner = this.parentStyleSheet;
            report(owner, {
              adds: [{ index: [...path, position], rule: css(rule, owner) }],
            });
          }
          return position;
        }
    ),
    wrapMethod(
      group,
      "deleteRule",
      (original) =>
        function deleteRule(this: CSSGroupingRule, index) {
          original.call(this, index);
          const path = rulePath(this);
          if (path) {
            report(this.parentStyleSheet, {
              removes: [{ index: [...path, index] }],
            });
          }
        }
    ),
    wrapMethod(
      declaration,
      "setProperty",
      (original) =>
        function setProperty(
          this: CSSStyleDeclaration,
          property,
          value,
          priority
        ) {
          original.call(this, property, value, priority);
          if (this.parentRule) {
            const set: NonNullable<StyleDeclarationData["set"]> = {
              property,
              value,
            };
            if (priority) {
              set.priority = priority;
            }
            declare(this, { set });
          }
        }
    ),
    wrapMethod(
      declaration,
      "removeProperty",
      (original) =>
        function removeProperty(this: CSSStyleDeclaration, property) {
          const value = original.call(this, property);
          if (this.parentRule) {
            declare(this, { remove: { property } });
          }
          return value;
        }
    ),
    observeSetter(view.Document.prototype, "adoptedStyleSheets", adopted),
    observeSetter(view.ShadowRoot.prototype, "adoptedStyleSheets", adopted),
  ];
  return () => {
    for (const stop of stops) {
      stop();
    }
  };
};
