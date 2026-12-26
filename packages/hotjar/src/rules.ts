import { later } from "@ownside/core/client";
import { observeSetter, wrapMethod } from "@ownside/replay/patch";

import type { ListedEvents, RuleChange } from "./events.js";
import { shortSelector } from "./selector.js";
import type { Sheets, Tree } from "./tree.js";

type Adopted = Pick<
  ListedEvents["adopted_style_sheets"],
  "nodeId" | "parentSelector" | "sheets"
>;
export interface RuleHooks {
  onAdopted: (change: Adopted) => void;
  onDeleted: (rules: RuleChange[]) => void;
  onInserted: (rules: RuleChange[]) => void;
}

const countRules = (rules: CSSRuleList): number => {
  let count = 0;
  for (const rule of rules) {
    count += 1;
    if ("cssRules" in rule && rule.cssRules instanceof CSSRuleList) {
      count += countRules(rule.cssRules);
    }
  }
  return count;
};
const readRules = (sheet: CSSStyleSheet) => {
  try {
    return sheet.cssRules;
  } catch {
    // Another site owns this stylesheet.
  }
};

/** Report the rules that scripts inserted, which the markup does not show. */
export const describeHiddenRules = () => {
  const changes: RuleChange[] = [];
  for (const sheet of document.styleSheets) {
    const { href, ownerNode } = sheet;
    const rules = href ? undefined : readRules(sheet);
    const written = ownerNode?.textContent?.split("{").length ?? 1;
    if (
      ownerNode instanceof Element &&
      rules?.length &&
      written - 1 < countRules(rules)
    ) {
      const parentSelector = shortSelector(ownerNode);
      for (const [index, rule] of [...rules].entries()) {
        changes.push({
          index: index + rules.length,
          parentSelector,
          rule: rule.cssText,
        });
      }
    }
  }
  return changes;
};

/** A page can revoke a blob address, so read a blob stylesheet after it loads. */
export const watchBlobSheets =
  (signal: AbortSignal, tree: Tree, hooks: RuleHooks) => (element: Element) => {
    if (
      !(element instanceof HTMLLinkElement) ||
      element.getAttribute("rel") !== "stylesheet" ||
      !element.getAttribute("href")?.startsWith("blob:")
    ) {
      return;
    }
    later(signal, 100, () => {
      const rules = element.sheet && readRules(element.sheet);
      if (rules) {
        const parentSelector = shortSelector(element);
        hooks.onInserted(
          Array.from(rules, (rule, index) => ({
            index: rules.length + index,
            nodeId: tree.id(element),
            parentSelector,
            rule: rule.cssText,
          }))
        );
      }
    });
  };

/** Follow the stylesheet methods, which change styles without DOM mutations. */
export const watchRules = (
  tree: Tree,
  sheets: Sheets,
  /** Run after the next mutation, when a detached element may have an ID. */
  afterMutation: (task: () => void) => void,
  hooks: RuleHooks
) => {
  const locate = (sheet: CSSStyleSheet) => {
    const constructed = sheets.find(sheet);
    const owner = sheet.ownerNode ?? constructed?.owner;
    return owner?.ownerDocument === document || owner === document
      ? { id: constructed?.id, owner }
      : undefined;
  };
  const describe = (
    place: NonNullable<ReturnType<typeof locate>>,
    change: Pick<RuleChange, "index" | "rule">
  ): RuleChange => ({
    ...change,
    id: place.id,
    isOnDocument: place.owner === document,
    nodeId: tree.id(place.owner),
    parentSelector:
      place.owner instanceof Element ? shortSelector(place.owner) : null,
  });
  const report = (
    sheet: CSSStyleSheet,
    change: Pick<RuleChange, "index" | "rule">,
    send: (rules: RuleChange[]) => void
  ) => {
    const place = locate(sheet);
    if (place) {
      send([describe(place, change)]);
    } else {
      afterMutation(() => {
        const attached = locate(sheet);
        if (attached) {
          send([describe(attached, change)]);
        }
      });
    }
  };

  const adopted = (root: Document | ShadowRoot) => {
    const host = root instanceof ShadowRoot ? root.host : undefined;
    const change = {
      sheets: sheets.describe(root.adoptedStyleSheets, host ?? root),
    };
    const send = () =>
      hooks.onAdopted({
        parentSelector: host ? shortSelector(host) : null,
        ...change,
        nodeId: tree.id(host ?? root),
      });
    if (!host || host.isConnected) {
      send();
    } else {
      afterMutation(send);
    }
  };

  const stops = [
    wrapMethod(
      CSSStyleSheet.prototype,
      "insertRule",
      (original) =>
        function insertRule(this: CSSStyleSheet, rule, index) {
          const position = original.call(this, rule, index);
          report(this, { index, rule }, hooks.onInserted);
          return position;
        }
    ),
    wrapMethod(
      CSSStyleSheet.prototype,
      "deleteRule",
      (original) =>
        function deleteRule(this: CSSStyleSheet, index) {
          original.call(this, index);
          report(this, { index }, hooks.onDeleted);
        }
    ),
    observeSetter(Document.prototype, "adoptedStyleSheets", adopted),
    observeSetter(ShadowRoot.prototype, "adoptedStyleSheets", adopted),
  ];
  return () => {
    for (const stop of stops) {
      stop();
    }
  };
};
