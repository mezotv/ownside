import { isSecret as isSecretField, memberOf } from "@ownside/core/forms";
import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isNumber,
  isText,
  listOf,
  parseFields,
} from "@ownside/core/values";

import { isData } from "./config.js";
import type { Context } from "./context.js";
import { targetOf } from "./element-facts.js";
import { textAt } from "./paths.js";
import { findOne, matchesSelector } from "./selectors.js";
import type { Setting, UrlTransform } from "./settings.js";

const usualLimit = 50;
const mostFailures = 3;

const isSecret = (element: Element) =>
  element instanceof HTMLInputElement &&
  (element.type === "hidden" || isSecretField(element));

/** Read a value deep inside an element or the window. Only plain data comes back. */
interface Reachable {
  [name: string]: Reachable | undefined;
}
const readPath = (source: Element | Window, path: string): Value => {
  // SAFETY: What is read is checked before it is used.
  let current: Reachable | undefined = source as (Element | Window) & Reachable;
  for (const name of path.split(".")) {
    if (Object(current) !== current) {
      return;
    }
    current = current?.[name];
    if (current instanceof Element && isSecret(current)) {
      return;
    }
  }
  // SAFETY: Anything else than data fails the check that follows.
  const found = current as Setting | undefined;
  return isData(found) ? found : undefined;
};
/** The element of a rule that is nearest to the click. It never is a secret field. */
const nearest = (selector: string, start: Element) => {
  for (
    let element: Element | null = start;
    element;
    element = memberOf(element, "parentElement")
  ) {
    const found = matchesSelector(element, selector)
      ? element
      : findOne(selector, element);
    if (found) {
      return isSecret(found) ? undefined : found;
    }
  }
};
/** Some rules of the server are packed as text. */
const readRule = (rule: Fields): Fields =>
  rule.selector ? rule : (parseFields(textAt(rule, "rule")) ?? {});
const collectOne = (rule: Fields, target?: Element): Value => {
  const selector = textAt(rule, "source") ?? textAt(rule, "selector");
  const path = textAt(rule, "path");
  if (!path) {
    return;
  }
  if (!selector) {
    return readPath(window, path);
  }
  const element = target ? nearest(selector, target) : findOne(selector);
  return element && !isSecret(element) ? readPath(element, path) : undefined;
};

/**
 * Add what an account chose to read from the page: to clicks on some features, and to the
 * address of every event.
 */
export const watchEventProperties = (
  { address, config, hub, report }: Context,
  features: () => Value
) => {
  const setting = config.value("eventPropertyTimeout");
  const limit = isNumber(setting) ? setting : usualLimit;
  let clickFailures = 0;
  let pageFailures = 0;
  const fits = (target: Element, selector: Value) => {
    if (!isText(selector)) {
      return false;
    }
    if (!config.flag("eventPropertyMatchParents")) {
      return matchesSelector(target, selector);
    }
    for (
      let element: Element | null = target;
      element;
      element = memberOf(element, "parentElement")
    ) {
      if (matchesSelector(element, selector)) {
        return true;
      }
    }
    return false;
  };
  const fromClick = (target: Element) => {
    const found: Fields = {};
    const start = performance.now();
    const isLate = () => performance.now() - start >= limit;
    for (const item of listOf(features())) {
      const { eventProperties, featureRule } = fieldsOf(item);
      if (isLate()) {
        break;
      }
      if (listOf(featureRule).some((selector) => fits(target, selector))) {
        for (const rule of listOf(eventProperties).map((one) =>
          readRule(fieldsOf(one))
        )) {
          if (!isLate() && rule.name) {
            found[String(rule.name)] = collectOne(rule, target);
          }
        }
      }
    }
    if (performance.now() - start > limit) {
      clickFailures += 1;
      report("Reading the properties of a click took too long");
    } else {
      clickFailures = 0;
    }
    return found;
  };
  const fromPage = (): Fields => {
    const found: Fields = {};
    if (pageFailures >= mostFailures) {
      return found;
    }
    const start = performance.now();
    for (const rule of listOf(config.value("eventPropertyConfigurations"))
      .map((item) => fieldsOf(item))
      .filter(({ name }) => name)) {
      if (performance.now() - start < limit) {
        const value = collectOne(rule);
        if (value !== undefined && value !== null) {
          found[`_pendo_${String(rule.name)}`] = value;
        }
      }
    }
    if (performance.now() - start > limit) {
      pageFailures += 1;
      report("Reading the properties of the page took too long");
    } else {
      pageFailures = 0;
    }
    return found;
  };
  hub.on("eventCaptured", ({ event, tracked }) => {
    const target = event && targetOf(event);
    if (
      tracked.type !== "click" ||
      !(target instanceof Element) ||
      clickFailures >= mostFailures
    ) {
      return;
    }
    const added = Object.fromEntries(
      Object.entries(fromClick(target)).filter(
        ([, value]) => value !== undefined
      )
    );
    if (Object.keys(added).length > 0) {
      tracked.eventProperties = {
        ...fieldsOf(tracked.eventProperties),
        ...added,
      };
    }
  });
  hub.on("deliverablesLoaded", () => {
    clickFailures = 0;
  });
  if (listOf(config.value("eventPropertyConfigurations")).length > 0) {
    const transform: UrlTransform = {
      action: "AddTo",
      attr: "search",
      data: fromPage,
    };
    hub.on("ready", () => {
      address.addInternal([transform]);
    });
  }
};
