import { numberOf } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";
import { rulePath, SheetIds } from "@ownside/replay/css";
import { isDocument, isElement, isShadowRoot } from "@ownside/replay/dom";

import { afterCall, afterSet } from "../hooks.js";
import { kinds } from "../kinds.js";
import type { CreateWatcher, Scope } from "../scope.js";
import { RuleDictionary } from "./rule-dictionary.js";
import { watchRuleStyles } from "./rule-styles.js";
import { onTrusted } from "./targets.js";

const longestRule = 16_000_000;
const maximumChanges = 10_000;
const throttlePeriod = 10_000;

/** A sheet of an element by the number of the element, or a constructed one by its own. */
type SheetPlace = [store: 1 | 2, id: number];
type Root = Document | ShadowRoot;

const shortPlace = ([store, id]: SheetPlace) =>
  store === 1 ? id : [store, id];

class Styles {
  readonly #scope: Scope;
  readonly #constructed = new SheetIds();
  readonly #dictionary: RuleDictionary | undefined;
  /** Rules that were named before have a number of their own. */
  readonly #rules = new WeakMap<CSSRule, number>();
  readonly #adopted = new Map<Root, CSSStyleSheet[]>();
  #nextRule = 0;
  #changes = 0;
  #periodStart = 0;
  #stopped = false;

  constructor(scope: Scope) {
    this.#scope = scope;
    const limit = numberOf(scope.page.settings.flags.CssRuleDictionaryMaxChars);
    this.#dictionary = limit ? new RuleDictionary(limit) : undefined;
  }

  snapshotOwner(owner: Element, sheet: CSSStyleSheet) {
    this.#snapshot([1, this.#scope.tree.id(owner)], sheet);
  }

  onReplace(sheet: CSSStyleSheet) {
    if (!sheet.ownerNode) {
      this.#snapshot([2, this.#constructed.assign(sheet)], sheet);
    }
  }

  onInsert(
    sheet: CSSStyleSheet | null,
    rule: string,
    index?: number,
    path?: number[]
  ) {
    const place = sheet && this.#placeOf(sheet);
    if (place && this.#allows()) {
      this.#write(shortPlace(place), [this.#clean(rule)], false, index, path);
    }
  }

  onDelete(sheet: CSSStyleSheet | null, index: number, path?: number[]) {
    const place = sheet && this.#placeOf(sheet);
    if (place && this.#allows()) {
      this.#record(kinds.deleteRule, [
        shortPlace(place),
        index,
        ...(path ? [path] : []),
      ]);
    }
  }

  onDisable(sheet: CSSStyleSheet, disabled: boolean) {
    const place = this.#placeOf(sheet);
    if (place) {
      this.#record(kinds.disabledSheet, [shortPlace(place), disabled]);
    }
  }

  onRuleStyle(rule: CSSStyleRule, values: Record<string, string>) {
    const sheet = rule.parentStyleSheet;
    const place = sheet && this.#placeOf(sheet);
    const path = rulePath(rule);
    if (!place || !path) {
      return;
    }
    const known = this.#rules.get(rule);
    const outer = path.slice(0, -1);
    const reference =
      known === undefined
        ? [
            1,
            shortPlace(place),
            path.at(-1),
            ...(outer.length > 0 ? [outer] : []),
          ]
        : [2, known];
    if (known === undefined) {
      this.#rules.set(rule, this.#nextRule);
      this.#nextRule += 1;
    }
    this.#record(kinds.ruleStyle, [reference, values]);
  }

  adopt(root: Root) {
    const { tree } = this.#scope;
    const sheets = [...root.adoptedStyleSheets];
    this.#adopted.set(root, sheets);
    const id = tree.id(root);
    if (!id) {
      return;
    }
    const ids = sheets.map((sheet) => {
      if (!this.#constructed.has(sheet)) {
        this.onReplace(sheet);
      }
      if (sheet.disabled) {
        this.onDisable(sheet, true);
      }
      return this.#constructed.assign(sheet);
    });
    this.#record(kinds.adoptedSheets, [id, ids]);
  }

  forget(root: Root) {
    this.#adopted.delete(root);
  }

  /** Scripts can also change the list itself, which fires nothing. */
  readonly tick = () => {
    for (const [root, sheets] of this.#adopted) {
      const current = root.adoptedStyleSheets;
      const same =
        current.length === sheets.length &&
        sheets.every((sheet, index) => sheet === current[index]);
      if (!same) {
        this.adopt(root);
      }
    }
  };

  expect(root: Root) {
    this.#adopted.set(root, []);
  }

  /** Nothing about styles follows once there were too many changes. */
  #record(kind: number, args: Value[]) {
    if (!this.#stopped) {
      this.#scope.record(kind, args);
    }
  }

  #placeOf(sheet: CSSStyleSheet): SheetPlace | undefined {
    const constructed = this.#constructed.get(sheet);
    if (constructed !== undefined) {
      return [2, constructed];
    }
    const id = this.#scope.tree.id(sheet.ownerNode);
    return id ? [1, id] : undefined;
  }

  #clean(rule: string) {
    return this.#scope.scrub.css(
      rule.length <= longestRule ? rule : ":root {--fs-dropped-large-rule: 0}"
    );
  }

  #snapshot(place: SheetPlace, sheet: CSSStyleSheet) {
    const rules: string[] = [];
    this.#record(kinds.sheet, [place]);
    try {
      for (const { cssText } of sheet.cssRules) {
        rules.push(this.#clean(cssText));
      }
    } catch {
      // The browser hides the rules of other sites.
      return;
    }
    this.#write(place, rules, true, 0);
  }

  #write(
    sheet: SheetPlace | number | (number | string)[],
    rules: string[],
    learns: boolean,
    index?: number,
    path?: number[]
  ) {
    const known = this.#dictionary?.lookUp(rules, learns);
    const isKnown = known !== undefined && rules.length > 0;
    if (isKnown && known.texts.length > 0) {
      this.#record(kinds.ruleTexts, [known.texts]);
    }
    this.#record(isKnown ? kinds.ruleIds : kinds.rules, [
      sheet,
      isKnown ? known.ids : rules,
      ...(index !== undefined || path ? [index] : []),
      ...(path ? [path] : []),
    ]);
  }

  /** Pages that change styles all the time would fill the recording. */
  #allows() {
    const now = Date.now();
    if (now - this.#periodStart > throttlePeriod) {
      this.#periodStart = now;
      this.#changes = 0;
    }
    this.#changes += 1;
    if (this.#changes > maximumChanges && !this.#stopped) {
      this.#record(kinds.throttled, [0]);
      this.#stopped = true;
    }
    return !this.#stopped;
  }
}

const watchRules = (scope: Scope, styles: Styles) => {
  const { CSSGroupingRule, CSSStyleSheet, StyleSheet } = scope.view;
  const sheets = CSSStyleSheet.prototype;
  const groups = CSSGroupingRule.prototype;
  afterCall(scope, sheets, "insertRule", (sheet, [rule, index]) =>
    styles.onInsert(sheet, rule, index)
  );
  afterCall(scope, sheets, "addRule", (sheet, [selector, body, index]) =>
    styles.onInsert(sheet, `${selector} {${body}}`, index)
  );
  afterCall(scope, sheets, "deleteRule", (sheet, [index]) =>
    styles.onDelete(sheet, index)
  );
  afterCall(scope, sheets, "removeRule", (sheet, [index = 0]) =>
    styles.onDelete(sheet, index)
  );
  afterCall(scope, sheets, "replaceSync", (sheet) => styles.onReplace(sheet));
  afterCall(scope, sheets, "replace", (sheet, _args, result) => {
    const settle = async () => {
      try {
        await result;
        styles.onReplace(sheet);
      } catch {
        // The page gets the same failure.
      }
    };
    void settle();
  });
  afterCall(scope, groups, "insertRule", (group, [rule, index]) =>
    styles.onInsert(group.parentStyleSheet, rule, index, rulePath(group))
  );
  afterCall(scope, groups, "deleteRule", (group, [index]) =>
    styles.onDelete(group.parentStyleSheet, index, rulePath(group))
  );
  afterSet(scope, StyleSheet.prototype, "disabled", (sheet, disabled) => {
    // SAFETY: Browsers only have CSS style sheets.
    styles.onDisable(sheet as CSSStyleSheet, Boolean(disabled));
  });
};

/** Record the rules of style sheets, which scripts can change without the markup. */
export const watchStyles: CreateWatcher = (scope) => {
  const { collect, view } = scope;
  const styles = new Styles(scope);
  watchRules(scope, styles);
  watchRuleStyles(scope, (rule, values) => styles.onRuleStyle(rule, values));
  for (const prototype of [
    view.Document.prototype,
    view.ShadowRoot.prototype,
  ]) {
    afterSet(scope, prototype, "adoptedStyleSheets", (root) =>
      styles.adopt(root)
    );
  }
  collect(styles.tick);

  const addOwner = (owner: HTMLLinkElement | HTMLStyleElement) => {
    const { sheet } = owner;
    if (!sheet) {
      return;
    }
    if (sheet.disabled) {
      styles.onDisable(sheet, true);
    }
    const isLink = owner.localName === "link";
    if (!isLink && (owner.textContent?.length ?? 0) < longestRule) {
      styles.snapshotOwner(owner, sheet);
    } else if (isLink && owner.classList.contains("fs-css-in-js")) {
      const snapshot = () => {
        if (owner.sheet) {
          styles.snapshotOwner(owner, owner.sheet);
        }
      };
      snapshot();
      onTrusted(scope, owner, ["load"], snapshot);
    }
  };

  return {
    onAdd({ node }) {
      if (isDocument(node) || isShadowRoot(node)) {
        styles.expect(node);
        if (node.adoptedStyleSheets.length > 0) {
          styles.adopt(node);
        }
      } else if (
        isElement(node) &&
        (node.localName === "style" || node.localName === "link")
      ) {
        // SAFETY: Both elements, also a style in SVG, can own a style sheet.
        addOwner(node as HTMLLinkElement | HTMLStyleElement);
      }
    },
    onRemove({ node }) {
      if (isDocument(node) || isShadowRoot(node)) {
        styles.forget(node);
      }
    },
  };
};
