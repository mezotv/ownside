import { every, later } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf, parseFields, textOf } from "@ownside/core/values";

import type { AttributeCipher } from "./attribute-cipher.js";
import { matchesText } from "./conditions.js";
import type { Run } from "./run.js";
import { findAll } from "./selectors.js";
import type { Settings } from "./settings.js";
import type { Transport } from "./transport.js";
import { withCacheKey } from "./transport.js";
import { isShown } from "./visibility.js";
import type { Visitor } from "./visitor.js";
import { version } from "./visitor.js";

const refresh = 300_000;
const throttle = 1_800_000;
const throttleKey = "apt.fm";

export const pageAddress = () => {
  const { hash, host, pathname, search } = window.location;
  return host + pathname + search + hash;
};
/** Whether a rule applies to an address. Rules without a scope apply nowhere. */
export const isInScope = (
  rule: Fields,
  address: string,
  settings: Settings
) => {
  const isMatch = (scope: Value) => {
    const { urlCondition, urlScope } = fieldsOf(scope);
    return settings.matches(textOf(urlScope) ?? "", address, {
      isNegated: urlCondition === "NOT",
    });
  };
  const scopes = listOf(rule.scopeRules);
  return rule.urlLogicalOperator === "AND"
    ? scopes.every((scope) => isMatch(scope))
    : scopes.some((scope) => isMatch(scope));
};
const textOfElement = (element: Element) =>
  element instanceof HTMLInputElement
    ? element.value.trim()
    : (element.textContent ?? "").trim();
const expectation = ({ text, textOperator }: Fields) => ({
  expected: String(listOf(text)[0] ?? "").trim(),
  operator: textOf(textOperator) ?? "",
});
/** Whether an element, or one around it, has the text that a rule asks for. */
export const matchesRule = (
  type: Value,
  textRules: Value,
  element: Element,
  usesShadowDom: boolean
) =>
  listOf(textRules).some((item) => {
    const rule = fieldsOf(item);
    const { expected, operator } = expectation(rule);
    if (type === "TEXT_ONLY_RULE") {
      return (
        isShown(element) &&
        matchesText(textOfElement(element), operator, expected)
      );
    }
    return findAll(textOf(rule.cssSelector) ?? "", usesShadowDom)
      .filter((found) => found.contains(element))
      .some(
        (found) =>
          isShown(found) &&
          matchesText(textOfElement(found), operator, expected)
      );
  });

const elementRules = new Set<Value>(["SELECTOR_TEXT_RULE", "TEXT_ONLY_RULE"]);
/** Allow every text to be reported again. */
export const forgetTexts = () => {
  window.localStorage.removeItem(throttleKey);
};
interface FeatureContext {
  cipher: AttributeCipher;
  /** Runs when the account's rules have arrived. */
  onLoaded: () => void;
  report: (matches: Fields[]) => void;
  /** Read the text of an element inside of the frames of the page. */
  textInFrames: (selector: string) => Promise<string | undefined>;
  run: Run;
  settings: Settings;
  signal: AbortSignal;
  transport: Transport;
  visitor: Visitor;
}
interface FeatureRule {
  feature: string;
  id: string;
  rule: Fields;
}
const matchOf = ({ feature, id }: FeatureRule, isMatch: boolean): Fields =>
  Object.fromEntries([
    ["id", feature],
    ["feme", id],
    ["femr", isMatch],
  ]);

const rulesOf = (features: Value[]): FeatureRule[] =>
  features.flatMap((item) => {
    const { featureId, mappedElements } = fieldsOf(item);
    return listOf(mappedElements).map((element) => {
      const rule = fieldsOf(element);
      return {
        feature: String(featureId ?? ""),
        id: String(rule.id ?? ""),
        rule,
      };
    });
  });

/** Reports features of the account whose text rules match the page. */
export class FeatureRules {
  #rules: FeatureRule[] = [];
  /** The rules as PX sent them. */
  raw: Value[] = [];
  #attempts: (() => void)[] = [];
  readonly #context: FeatureContext;
  constructor(context: FeatureContext) {
    this.#context = context;
  }
  start() {
    this.#load({ wsv: version });
    every(this.#context.signal, refresh, () =>
      this.#load(withCacheKey({ wsv: version }))
    );
  }
  #load(extra: Fields) {
    const { settings, transport, visitor } = this.#context;
    if (!settings.is("enableTag")) {
      return;
    }
    const { signal: run } = this.#context.run;
    const work = async () => {
      const answer = await transport.read(
        `${settings.api}/api/v1/feature/client`,
        { parameters: { ...visitor.facts, ...extra } }
      );
      if (Array.isArray(answer?.value)) {
        await this.use(answer.value);
        if (!run.aborted) {
          this.#context.onLoaded();
        }
      }
    };
    void work();
  }
  async use(features: Value[]) {
    const { cipher } = this.#context;
    const rules = rulesOf(features);
    this.raw = features;
    this.#rules = cipher.isOn
      ? await Promise.all(
          rules.map(async (item) => {
            const textElementRules = await cipher.rules(
              item.rule.textElementRules
            );
            return { ...item, rule: { ...item.rule, textElementRules } };
          })
        )
      : rules;
  }
  /** Features that a clicked element belongs to, whatever the address is. */
  matching(element: Element): Fields[] {
    const usesShadowDom = this.#context.settings.is("usesShadowDom");
    const found = this.#rules.filter(
      ({ rule }) =>
        elementRules.has(rule.type) &&
        matchesRule(rule.type, rule.textElementRules, element, usesShadowDom)
    );
    return [...new Set(found.map(({ feature }) => feature))].map((id) => ({
      id,
      rules: found
        .filter(({ feature }) => feature === id)
        .map(({ rule }) => rule),
    }));
  }
  /** Report what a frame found, as far as the rules cover this address. */
  accept(matches: Value[]) {
    const { report, settings } = this.#context;
    const address = pageAddress();
    const accepted = matches.flatMap((item) => {
      const { id, rules } = fieldsOf(item);
      const rule = listOf(rules)
        .map((value) => fieldsOf(value))
        .find((value) => isInScope(value, address, settings));
      return rule
        ? [
            matchOf(
              { feature: String(id ?? ""), id: String(rule.id ?? ""), rule },
              true
            ),
          ]
        : [];
    });
    if (accepted.length > 0) {
      report(accepted);
    }
  }
  /** Report features that belong to a clicked element. */
  click(element: Element) {
    const usesShadowDom = this.#context.settings.is("usesShadowDom");
    const address = pageAddress();
    const reported = new Set<string>();
    const matches: Fields[] = [];
    for (const item of this.#rules) {
      const { feature, id, rule } = item;
      if (
        elementRules.has(rule.type) &&
        feature &&
        id &&
        !reported.has(feature) &&
        isInScope(rule, address, this.#context.settings) &&
        matchesRule(rule.type, rule.textElementRules, element, usesShadowDom)
      ) {
        reported.add(feature);
        matches.push(matchOf(item, true));
      }
    }
    if (matches.length > 0) {
      this.#context.report(matches);
    }
  }
  /** Look for texts of features a few times after a click. */
  lookForTexts() {
    const { settings } = this.#context;
    const { signal: run } = this.#context.run;
    if (!settings.is("textMatchEnabled")) {
      return;
    }
    for (const cancel of this.#attempts) {
      cancel();
    }
    const delay = settings.number("delayClickEventTime");
    this.#attempts = [1, 2, 3].map((count) =>
      later(run, delay * count, () => {
        void this.#matchTexts(run);
      })
    );
  }
  async #matchTexts(run: AbortSignal) {
    const rules = this.#rules.filter(
      ({ rule }) => rule.type === "TEXT_ELEMENT"
    );
    const shown = await Promise.all(
      rules.map(({ rule }) => this.#isFound(rule))
    );
    if (run.aborted) {
      return;
    }
    const seen = parseFields(window.localStorage.getItem(throttleKey)) ?? {};
    let isNew = false;
    const matches = rules.map((item, index) => {
      const { feature, id } = item;
      const { [id]: _previous, ...others } = fieldsOf(seen[feature]);
      if (!shown[index]) {
        seen[feature] = others;
        return matchOf(item, false);
      }
      const { timestamp } = fieldsOf(fieldsOf(seen[feature])[id]);
      if (Date.now() - Number(timestamp ?? 0) < throttle) {
        return matchOf(item, false);
      }
      isNew = true;
      seen[feature] = { ...others, [id]: { timestamp: Date.now() } };
      return matchOf(item, true);
    });
    if (matches.length > 0) {
      window.localStorage.setItem(throttleKey, JSON.stringify(seen));
    }
    if (isNew) {
      this.#context.report(matches);
    }
  }
  /** Whether every text of a rule is in the page or in one of its frames. */
  async #isFound(rule: Fields) {
    const { settings, textInFrames } = this.#context;
    if (!isInScope(rule, pageAddress(), settings)) {
      return false;
    }
    const found = await Promise.all(
      listOf(rule.textElementRules).map(async (item) => {
        const fields = fieldsOf(item);
        const selector = textOf(fields.cssSelector) ?? "";
        const [element] = findAll(selector, settings.is("usesShadowDom"));
        const { expected, operator } = expectation(fields);
        const own = element && isShown(element) ? textOfElement(element) : "";
        const text = own || ((await textInFrames(selector)) ?? "");
        return text !== "" && matchesText(text, operator, expected);
      })
    );
    return found.every(Boolean);
  }
}
