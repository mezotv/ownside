import type { Form, TeaserData } from "./data.js";
import { showsOnDevice } from "./device.js";
import { isDelaying, passes, readTriggers } from "./rules.js";
import type { PageState, Trigger } from "./rules.js";

/** A direct form does not wait in the queue. A stock set places a button for the form. */
export type Purpose = "direct" | "form" | "qualify" | "stock" | "teaser";
/** Rules that hold together. The set fires once, and again after a new page. */
export interface RuleSet {
  done: boolean;
  form: Form;
  purpose: Purpose;
  /** Rules that must fail, such as the timeout of a form that was closed. */
  refused: readonly Trigger[];
  rules: readonly Trigger[];
}

const embedded = new Set([
  "COOKIE_TIMEOUT",
  "FORM_ENGAGEMENT",
  "JS_CUSTOM_TRIGGER",
  "SUPPRESS_SUCCESS_FORM",
  "TEASER_TIMEOUT",
]);
/** These can turn false on the same page, which arms the set again. */
const reversible = new Set([
  "BACK_IN_STOCK",
  "PAGE_VISITS",
  "URL_PATH_PATTERNS",
]);
const defaultTimeout = 90;

/** The teaser for this device. One for every device comes second. */
export const teaserOf = ({ teasers }: Form): TeaserData | undefined => {
  const fitting = teasers.filter(showsOnDevice);
  return (
    fitting.find(
      ({ data }) =>
        data.deviceType && !["ALL", "BOTH"].includes(String(data.deviceType))
    ) ??
    fitting[0] ??
    teasers[0]
  );
};
const showsBefore = (form: Form) =>
  ["DISPLAY_BEFORE", "DISPLAY_BEFORE_AND_AFTER"].includes(
    teaserOf(form)?.order ?? ""
  );
export const showsAfter = (form: Form) =>
  ["DISPLAY_AFTER", "DISPLAY_BEFORE_AND_AFTER"].includes(
    teaserOf(form)?.order ?? ""
  );

const make = (
  form: Form,
  purpose: Purpose,
  rules: readonly Trigger[],
  refused: readonly Trigger[] = []
): RuleSet => ({ done: false, form, purpose, refused, rules });

const forEmbed = (form: Form, triggers: readonly Trigger[]) => [
  make(form, "form", [
    ...triggers.filter(
      (trigger) => !isDelaying(trigger) && !embedded.has(trigger[0])
    ),
    ["ELEMENT_EXISTS", `div.klaviyo-form-${CSS.escape(form.id)}`],
  ]),
];

const isTimeout = ([name]: Trigger) => name === "COOKIE_TIMEOUT";

/** Turn the settings of a form into the rule sets that show it or its teaser. */
export const createRuleSets = (form: Form): RuleSet[] => {
  const triggers = readTriggers(form.triggers);
  if (form.type === "EMBED") {
    return forEmbed(form, triggers);
  }
  // The page can ask for every form that is not embedded.
  const direct = make(form, "direct", [["JS_CUSTOM_TRIGGER", true]]);
  const stock = triggers.filter(([name]) => name === "BACK_IN_STOCK");
  if (stock.length > 0) {
    return [make(form, "stock", stock), direct];
  }
  if (triggers.some(([name]) => name === "JS_CUSTOM_TRIGGER")) {
    return [direct, ...(showsBefore(form) ? [make(form, "teaser", [])] : [])];
  }
  if (!triggers.some(([name]) => name === "COOKIE_TIMEOUT")) {
    triggers.push(["COOKIE_TIMEOUT", defaultTimeout]);
  }
  const waiting = triggers.filter(isDelaying);
  const mandatory = triggers.filter((trigger) => !isDelaying(trigger));
  const sets =
    form.data.independentTriggers === true && waiting.length > 0
      ? waiting.map((trigger) => make(form, "form", [...mandatory, trigger]))
      : [make(form, "form", triggers)];
  sets.push(direct);
  if (form.allocation < 1) {
    sets.push(make(form, "qualify", mandatory));
  }
  if (showsBefore(form) && waiting.length > 0) {
    sets.push(make(form, "teaser", mandatory));
  }
  if (showsAfter(form)) {
    sets.push(
      make(
        form,
        "teaser",
        mandatory.filter((trigger) => !isTimeout(trigger)),
        mandatory.filter(isTimeout)
      )
    );
  }
  return sets;
};

/** Report whether the set fires now. */
export const evaluate = (
  set: RuleSet,
  state: PageState,
  isNewPage: boolean
) => {
  const holds = (trigger: Trigger) => passes(trigger, state, set.form.id);
  if (isNewPage) {
    set.done = false;
  }
  if (set.done) {
    set.done = set.rules.filter(([name]) => reversible.has(name)).every(holds);
    return false;
  }
  set.done =
    set.rules.every(holds) && !set.refused.some((trigger) => holds(trigger));
  return set.done;
};
