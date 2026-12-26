import { isSecret } from "@ownside/core/forms";
import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isFlag,
  isNumber,
  isText,
  listOf,
  textOf,
} from "@ownside/core/values";

import type { PageAddress } from "./addresses.js";
import { addressOf } from "./addresses.js";
import { matchesRule } from "./feature-rules.js";
import { findAll } from "./selectors.js";
import type { Settings } from "./settings.js";
import { decoded } from "./text.js";
import type { PxTrackedEvent } from "./tracker.js";

/** Known to the server only, which fills them in itself. */
const serverFacts = new Set([
  "browserType",
  "device",
  "platformType",
  "platformVersion",
]);
const longest = 255;
interface Reachable {
  readonly [name: string]: Reachable | Value;
}
const simple = (value: Value): Value => {
  if (isText(value)) {
    return value.slice(0, longest);
  }
  return isNumber(value) || isFlag(value) ? value : "";
};
/** Read a simple value below `window` or `document`. Anything else is empty. */
const reach = (start: Reachable, path: string): Value => {
  let current: Reachable | Value = start;
  for (const name of path.split(".")) {
    if (current === null || current === undefined) {
      return "";
    }
    // SAFETY: Any value but null and undefined can be asked for a member.
    current = (current as Reachable)[name];
  }
  // SAFETY: `simple` checks the value itself.
  return simple(current as Value);
};
const fromScript = (path: string) => {
  try {
    const page: object = window;
    const text = path.trim();
    const isKnown = text.startsWith("window.") || text.startsWith("document.");
    // SAFETY: Only named members are read, and their values are checked.
    return isKnown
      ? reach(page as Reachable, text.replace(/^window\./u, ""))
      : "";
  } catch {
    return "";
  }
};
const cut = (address: string, before: Value, after: Value) => {
  let rest = address;
  if (isText(before) && before && rest.includes(before)) {
    rest = rest.slice(rest.indexOf(before) + before.length);
  }
  if (isText(after) && after && rest.includes(after)) {
    rest = rest.slice(0, rest.indexOf(after));
  }
  return rest === address ? "" : rest;
};
const parameterOf = (address: string, name: Value) => {
  const { query } = addressOf(address);
  const pair = query
    .replace(/^\?/u, "")
    .split("&")
    .map((part) => part.split("="))
    .find(([key]) => key === name);
  return decoded(pair?.[1] ?? "");
};
const fromEvent = (name: Value, page: PageAddress) => {
  switch (name) {
    case "screenHeight": {
      return window.innerHeight;
    }
    case "screenWidth": {
      return window.innerWidth;
    }
    case "urlPageTitle": {
      return page.title;
    }
    case "urlSchema": {
      return page.scheme;
    }
    case "urlReferrer": {
      return page.referrer;
    }
    default: {
      return serverFacts.has(textOf(name) ?? "") ? "OOB" : "";
    }
  }
};
/** Whether a rule with an ID covers an address. Unlike other rules, "OR" is no word here. */
const isListed = (rule: Fields, address: string, settings: Settings) => {
  if (!rule.id) {
    return false;
  }
  const { scopeRules, urlLogicalOperator } = rule;
  const scopes = listOf(scopeRules)
    .map((scope) => fieldsOf(scope))
    .filter(({ urlScope }) => Boolean(urlScope));
  const isMatch = ({ urlCondition, urlScope }: Fields) => {
    const isNegated = urlCondition === "NOT";
    return settings.matches(String(urlScope), address, { isNegated });
  };
  return !urlLogicalOperator || urlLogicalOperator === "URL_SCOPES_CONDITION_OR"
    ? scopes.some((scope) => isMatch(scope))
    : scopes.length > 0 && scopes.every((scope) => isMatch(scope));
};
const withoutScheme = (address: string) =>
  address.replace(/^[a-z][a-z\d+.-]*:\/\//iu, "");
interface Feature {
  id: string;
  properties: string[];
  rules: Fields[];
}

/** Reads the properties that the account wants to see with some events. */
export class PageProperties {
  #features: Feature[] = [];
  #metadata: Fields = {};
  #properties = new Map<string, Fields>();
  readonly #settings: Settings;
  readonly #address: () => string;
  constructor(settings: Settings, address: () => string) {
    this.#settings = settings;
    this.#address = address;
  }
  load(configuration: Fields) {
    this.#metadata = configuration;
    this.#properties = new Map(
      listOf(configuration.trackingPropertiesMetadata).map((item) => {
        const property = fieldsOf(item);
        return [String(property.id), property];
      })
    );
    this.#features = listOf(configuration.clientSideFeatureMatchMetadata).map(
      (item) => {
        const feature = fieldsOf(item);
        return {
          id: String(feature.featureId ?? ""),
          properties: listOf(feature.trackingPropertiesId).map(String),
          rules: listOf(feature.allMappedElements).map((rule) =>
            fieldsOf(rule)
          ),
        };
      }
    );
  }
  /** What frames need for reading the properties of a click. */
  get forFrames(): Fields {
    const pageUrl = this.#address();
    const scope = withoutScheme(pageUrl);
    const ids = new Set(
      this.#features
        .filter(({ rules }) =>
          rules.some(
            (rule) =>
              rule.type !== "URL" && isListed(rule, scope, this.#settings)
          )
        )
        .map(({ id }) => id)
    );
    return {
      clickTrackingFeatures: listOf(
        this.#metadata.clientSideFeatureMatchMetadata
      ).filter((item) => ids.has(String(fieldsOf(item).featureId ?? ""))),
      pageUrl,
      trackingPropertiesMetaData: listOf(
        this.#metadata.trackingPropertiesMetadata
      ),
    };
  }
  #isClickProperty(id: string) {
    return this.#properties.get(id)?.propertyType === "CLICK";
  }
  /** Read properties of elements. The others stay empty. */
  readElements(ids: string[]): Fields {
    return Object.fromEntries(
      ids.map((id): [string, Value] => {
        const { clickDetails, propertyType } = this.#properties.get(id) ?? {};
        return [
          id,
          propertyType === "CLICK"
            ? simple(this.#fromElement(fieldsOf(clickDetails)))
            : "",
        ];
      })
    );
  }
  /** What a frame reads for a click in it. The page checked the address. */
  resolveInFrame(target: Element): Fields | undefined {
    const found = this.#features.filter(({ rules }) =>
      rules.some((rule) => rule.type !== "URL" && this.#isClicked(rule, target))
    );
    return this.#features.length > 0
      ? this.readElements([
          ...new Set(found.flatMap(({ properties }) => properties)),
        ])
      : undefined;
  }
  /** Properties of elements that this page and the frame of an event lack. */
  missing(event: PxTrackedEvent): string[] {
    const known = event.fromFrames ?? {};
    const open = this.#idsOf(event).filter(
      (id) => this.#isClickProperty(id) && !known[id]
    );
    const own = this.readElements(open);
    return open.filter((id) => own[id] === "");
  }
  #idsOf(event: PxTrackedEvent) {
    if (event.frame && event.type !== "feature") {
      return Object.keys(event.fromFrames ?? {});
    }
    return [
      ...new Set(
        this.#matching(event, withoutScheme(this.#address())).flatMap(
          ({ properties }) => properties
        )
      ),
    ];
  }
  #isClicked(rule: Fields, target: Element) {
    const usesShadowDom = this.#settings.is("usesShadowDom");
    if (rule.type === "EVENT") {
      const selector = textOf(listOf(rule.selectors)[0]) ?? "";
      return findAll(selector, usesShadowDom).some((found) =>
        found.contains(target)
      );
    }
    return matchesRule(
      rule.type,
      fieldsOf(rule.textElementRuleSet).textElementRules,
      target,
      usesShadowDom
    );
  }
  #matching({ properties, target, type }: PxTrackedEvent, address: string) {
    if (type === "feature") {
      const ids = new Set(
        listOf(properties?.fmf).map((match) => String(fieldsOf(match).id))
      );
      return this.#features.filter(({ id }) => ids.has(id));
    }
    const isInRange = (rule: Fields) => isListed(rule, address, this.#settings);
    if (type === "pageview") {
      return this.#features.filter(({ rules }) =>
        rules.some((rule) => rule.type === "URL" && isInRange(rule))
      );
    }
    return target && (type === "click" || type === "linkClick")
      ? this.#features.filter(
          ({ rules }) =>
            rules.some((rule) => rule.type !== "URL" && isInRange(rule)) &&
            rules.some((rule) => this.#isClicked(rule, target))
        )
      : [];
  }
  #fromElement({ selectorText, selectorValue }: Fields) {
    const name = textOf(selectorValue) ?? "";
    const [element] = findAll(
      textOf(selectorText) ?? "",
      this.#settings.is("usesShadowDom")
    );
    const isHidden =
      /value/iu.test(name) &&
      element instanceof HTMLInputElement &&
      isSecret(element);
    if (!element || !name || isHidden) {
      return "";
    }
    const node: object = element;
    // SAFETY: `reach` checks the value that it finds.
    return name in element
      ? reach(node as Reachable, name)
      : (element.getAttribute(name) ?? "");
  }
  #resolve(property: Fields, page: PageAddress, address: string): Value {
    const details = fieldsOf(property.pageDetails);
    switch (property.propertyType) {
      case "PAGE": {
        const { pagePropertyType: kind } = details;
        if (kind === "URL") {
          return cut(address, details.urlIgnoreBefore, details.urlIgnoreAfter);
        }
        return kind === "QUERY_PARAMETER" || kind === "UTM_PARAMETER"
          ? parameterOf(address, details.parameter)
          : "";
      }
      case "CLICK": {
        return this.#fromElement(fieldsOf(property.clickDetails));
      }
      case "JS_FUNC": {
        const { javascriptObject } = fieldsOf(property.jsFuncDetails);
        return fromScript(textOf(javascriptObject) ?? "");
      }
      case "OOB": {
        return fromEvent(property.name, page);
      }
      default: {
        return "";
      }
    }
  }
  /** The properties of the features that an event belongs to. */
  resolve(event: PxTrackedEvent, page: PageAddress): Fields {
    if (this.#features.length === 0) {
      return {};
    }
    const address = this.#address();
    const { frame, fromFrames = {} } = event;
    const read = (id: string) => {
      const property = this.#properties.get(id);
      return property ? simple(this.#resolve(property, page, address)) : "";
    };
    return Object.fromEntries(
      this.#idsOf(event)
        .map((id): [string, Value] => {
          const given = fromFrames[id] ?? "";
          const isGiven = frame !== undefined && given !== "";
          const own = isGiven ? given : read(id);
          return [id, own === "" ? given : own];
        })
        .filter(([, value]) => value !== "")
    );
  }
}
