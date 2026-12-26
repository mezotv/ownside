import type { CaptureResult } from "./options.js";
import { matchesOperator, matchesPattern } from "./property-match.js";
import {
  isMissing,
  isText,
  leadingNumber,
  listOf,
  recordOf,
  textOf,
  textsOf,
} from "./values.js";
import type { Properties, Value } from "./values.js";

const special = /[.*+?^${}()|[\]\\]/gu;
/** Compare text as PostHog's actions do. In "contains", % and _ are wildcards. */
const matchesText = (given: Value, wanted: string, mode: string) => {
  if (isMissing(given)) {
    return false;
  }
  const text = String(given);
  if (mode === "contains") {
    const pattern = wanted
      .replaceAll(special, String.raw`\$&`)
      .replaceAll("_", ".")
      .replaceAll("%", ".*");
    return new RegExp(pattern, "iu").test(text);
  }
  return mode === "regex" ? matchesPattern(text, wanted) : text === wanted;
};

const elementsOf = (properties: Properties) =>
  listOf(properties.$elements).map(recordOf);
const chainOf = (properties: Properties) =>
  textOf(properties.$elements_chain) ?? "";
/** Read one attribute of every element in a serialized chain. */
const chainValues = (chain: string, name: "href" | "text") =>
  [
    ...chain.matchAll(new RegExp(`(?::|")${name}="(?<value>.*?)"`, "gu")),
  ].flatMap(({ groups }) => groups?.value ?? []);

const matchesAddress = (step: Properties, properties: Properties) => {
  const wanted = textOf(step.url);
  return (
    !wanted ||
    matchesText(
      "$current_url" in properties ? properties.$current_url : location.href,
      wanted,
      textOf(step.url_matching) || "contains"
    )
  );
};
const matchesLink = (step: Properties, properties: Properties) => {
  const wanted = textOf(step.href);
  if (!wanted) {
    return true;
  }
  const elements = elementsOf(properties);
  const given =
    elements.length > 0
      ? elements.map(({ href }) => href)
      : chainValues(chainOf(properties), "href").slice(0, 1);
  return given.some((href) =>
    matchesText(href, wanted, textOf(step.href_matching) || "exact")
  );
};
const matchesLabel = (step: Properties, properties: Properties) => {
  const wanted = textOf(step.text);
  if (!wanted) {
    return true;
  }
  const elements = elementsOf(properties);
  const given =
    elements.length > 0
      ? elements.flatMap(({ $el_text: own, text }) => [text, own])
      : chainValues(chainOf(properties), "text");
  return given.some((text) =>
    matchesText(text, wanted, textOf(step.text_matching) || "exact")
  );
};
const matchesSelector = (step: Properties, properties: Properties) => {
  const wanted = textOf(step.selector);
  if (!wanted || textsOf(properties.$element_selectors).includes(wanted)) {
    return true;
  }
  const chain = chainOf(properties);
  const pattern = textOf(step.selector_regex);
  return Boolean(pattern && chain) && matchesPattern(chain, pattern ?? "");
};

const matchesProperty = (filter: Properties, properties: Properties) => {
  const { key, operator, value } = filter;
  const given = properties[String(key)];
  const isSet = !isMissing(given);
  if (operator === "is_set" || operator === "is_not_set") {
    return isSet === (operator === "is_set");
  }
  const wanted = (Array.isArray(value) ? value : [value])
    .filter((item) => !isMissing(item))
    .map(String);
  if (operator === "gte" || operator === "lte") {
    const number = isSet ? leadingNumber(String(given)) : Number.NaN;
    return wanted
      .map(leadingNumber)
      .some((limit) =>
        operator === "gte" ? number >= limit : number <= limit
      );
  }
  return matchesOperator(textOf(operator) || "exact", wanted, given);
};

const matchesStep = (step: Properties, event: string, given: Properties) =>
  (!step.event || step.event === event) &&
  matchesAddress(step, given) &&
  matchesLink(step, given) &&
  matchesLabel(step, given) &&
  matchesSelector(step, given) &&
  listOf(step.properties)
    .map(recordOf)
    .every((filter) => matchesProperty(filter, given));

const stepsOf = (action: Properties) => listOf(action.steps).map(recordOf);
/** Whether an event is one of the steps of an action from the project. */
export const matchesAction = (
  action: Properties,
  { event, properties }: Pick<CaptureResult, "event" | "properties">
) => stepsOf(action).some((step) => matchesStep(step, event, properties));

/** Selectors that autocapture must report, so that actions can match them. */
export const actionSelectors = (actions: readonly Properties[]) =>
  new Set(
    actions
      .flatMap(stepsOf)
      .map(({ selector }) => selector)
      .filter(isText)
      .filter(Boolean)
  );

/** Whether event properties satisfy filters that are keyed by property name. */
export const matchesNamedFilters = (filters: Value, properties: Properties) =>
  Object.entries(recordOf(filters)).every(([name, rule]) => {
    const { operator, values } = recordOf(rule);
    return matchesOperator(
      textOf(operator) || "exact",
      values,
      properties[name]
    );
  });
