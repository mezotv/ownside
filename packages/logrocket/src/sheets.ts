import { guarded, inspect, isMethod } from "./items.js";
import type { Item } from "./items.js";

const mutators = new Set<string | symbol>([
  "pop",
  "push",
  "shift",
  "splice",
  "unshift",
]);

/** Rules of a style sheet, unless it comes from another origin. */
export const readRules = (sheet: CSSStyleSheet) =>
  guarded(() => [...sheet.cssRules]);

/**
 * Identifiers that connect changes with recorded style sheets. Constructed sheets are
 * numbered for the page and nested rules for their sheet.
 */
export const createSheetIds = () => {
  let sheets = new WeakMap<CSSStyleSheet, number>();
  let nextSheet = 1;
  const groups = new WeakMap<CSSRule, number>();
  const nextGroups = new WeakMap<CSSStyleSheet, number>();
  const registerGroup = (rule: CSSRule, sheet: CSSStyleSheet) => {
    if (!("cssRules" in rule) || !("insertRule" in rule)) {
      return;
    }
    if (!groups.has(rule)) {
      const id = nextGroups.get(sheet) ?? 1;
      groups.set(rule, id);
      nextGroups.set(sheet, id + 1);
    }
    // SAFETY: Rules with insertRule list the rules that they contain.
    for (const child of (rule as CSSGroupingRule).cssRules) {
      registerGroup(child, sheet);
    }
  };
  const register = (rule: CSSRule | undefined) => {
    if (rule?.parentStyleSheet) {
      registerGroup(rule, rule.parentStyleSheet);
    }
  };
  return {
    assign(sheet: CSSStyleSheet) {
      const id = sheets.get(sheet) ?? nextSheet;
      nextSheet = Math.max(nextSheet, id + 1);
      sheets.set(sheet, id);
      return id;
    },
    groupOf: (rule: CSSRule) => groups.get(rule),
    of: (sheet: CSSStyleSheet) => sheets.get(sheet),
    /** Read a sheet as text and number the groups in it. */
    read(sheet: CSSStyleSheet) {
      const rules = readRules(sheet);
      if (!rules) {
        return;
      }
      for (const rule of rules) {
        register(rule);
      }
      return rules.map(({ cssText }) => cssText).join("");
    },
    register,
    reset() {
      sheets = new WeakMap();
      nextSheet = 1;
    },
  };
};
export type SheetIds = ReturnType<typeof createSheetIds>;

/** Report assignments to `adoptedStyleSheets` and changes to the list itself. */
export const observeAdoption = <Root extends Document | ShadowRoot>(
  prototype: Root,
  report: (root: Root) => void
) => {
  const descriptor = Object.getOwnPropertyDescriptor(
    prototype,
    "adoptedStyleSheets"
  );
  const { get, set } = descriptor ?? {};
  if (!descriptor?.configurable || !get || !set) {
    return () => {
      // The browser has no constructed style sheets.
    };
  }
  const lists = new WeakMap<CSSStyleSheet[], CSSStyleSheet[]>();
  const watch = (root: Root, sheets: CSSStyleSheet[]) => {
    const known = lists.get(sheets);
    if (known) {
      return known;
    }
    const proxy = new Proxy(sheets, {
      get(target, key) {
        // SAFETY: Reading an unknown key of a list gives undefined.
        const value = inspect(target[key as keyof CSSStyleSheet[]]);
        if (!isMethod(value)) {
          return value;
        }
        // SAFETY: The page chooses the arguments, which pass through unchanged.
        const method = value as (...args: Item[]) => Item;
        return (...args: Item[]) => {
          const result = method.apply(target, args);
          if (mutators.has(key)) {
            report(root);
          }
          return result;
        };
      },
      set(target, key, value: CSSStyleSheet) {
        const isSet = Reflect.set(target, key, value);
        if (isSet) {
          report(root);
        }
        return isSet;
      },
    });
    lists.set(sheets, proxy);
    return proxy;
  };
  const replacement = function replacement(
    this: Root,
    sheets: CSSStyleSheet[]
  ) {
    set.call(this, sheets);
    report(this);
  };
  Object.defineProperty(prototype, "adoptedStyleSheets", {
    ...descriptor,
    get(this: Root) {
      return watch(this, get.call(this));
    },
    set: replacement,
  });
  return () => {
    if (
      Object.getOwnPropertyDescriptor(prototype, "adoptedStyleSheets")?.set ===
      replacement
    ) {
      Object.defineProperty(prototype, "adoptedStyleSheets", descriptor);
    }
  };
};
