import { parseValue } from "@ownside/core/values";

import {
  describe,
  isList,
  isThing,
  isWord,
  itemsOf,
  memberOf,
} from "./items.js";
import type { Item, Items } from "./items.js";
import { isSecret } from "./page-safety.js";
import type { AdobeHost } from "./page.js";
import type { RootLogger } from "./satellite-logger.js";
import { createStorage } from "./satellite-storage.js";
import type { DataElement, ModuleRun, RuleEvent } from "./satellite-types.js";

const deepest = 10;
const eventNames = new Set(["event", "target", "this"]);
const attributeCall = /^getAttribute\((?<name>.+)\)$/u;

const cleanText = (text: string) => text.replaceAll(/\s+/gu, " ").trim();

const special = (value: Item, name: string) => {
  const text = memberOf(value, "textContent");
  if (name === "@text") {
    return text;
  }
  if (name === "@cleanText") {
    return isWord(text) ? cleanText(text) : text;
  }
  throw new TypeError(`${name} is not a special property.`);
};
/** Follow the names of a token such as `%this.getAttribute(id)%`. */
const follow = (start: Item, names: string[], supportsSpecial = false) => {
  let value = start;
  for (const name of names) {
    if (value === null || value === undefined) {
      return;
    }
    const attribute = attributeCall.exec(name)?.groups?.name;
    if (/^value$/iu.test(attribute ?? name) && isSecret(value)) {
      return;
    }
    if (supportsSpecial && name.startsWith("@")) {
      value = special(value, name);
    } else if (attribute && value instanceof Element) {
      value = value.getAttribute(attribute);
    } else {
      value = memberOf(value, name);
    }
  }
  return value;
};

export interface ValueSources {
  dataElements: Record<string, DataElement>;
  emptyForMissing: boolean;
  logger: RootLogger;
  moduleRun: (path: string) => ModuleRun;
}

/** Data elements, custom variables and the `%name%` tokens that stand for them. */
export const createValues = (
  host: AdobeHost,
  { dataElements, emptyForMissing, logger, moduleRun }: ValueSources
) => {
  const prefix = "com.adobe.reactor.dataElements.";
  const session = createStorage(host, "sessionStorage", prefix);
  const visitor = createStorage(host, "localStorage", prefix);
  const pageview = new Map<string, Item>();
  const variables: Items = {};
  const reading: string[] = [];
  const definitionOf = (name: string) =>
    Object.hasOwn(dataElements, name) ? dataElements[name] : undefined;

  /** Keep a value for later reads, or read the one that was kept. */
  const remember = (
    name: string,
    duration: NonNullable<DataElement["storageDuration"]>,
    value: Item
  ): Item => {
    const present = value !== null && value !== undefined;
    if (duration === "pageview") {
      if (present) {
        pageview.set(name, value);
      }
      return present ? value : pageview.get(name);
    }
    const area = duration === "session" ? session : visitor;
    if (!present) {
      const kept = area.get(name);
      return kept === null ? null : parseValue(kept);
    }
    const text = describe(value);
    if (text) {
      area.set(name, text);
    }
    return value;
  };

  const values = {
    getDataElementValue(name: string, event?: RuleEvent): Item {
      const definition = definitionOf(name);
      if (!definition) {
        return emptyForMissing ? "" : undefined;
      }
      let value: Item;
      try {
        const settings = values.replaceTokens(definition.settings ?? {}, event);
        // SAFETY: Without an event the module sees undefined, as in the original.
        const read = moduleRun(definition.modulePath)(
          settings,
          event as RuleEvent
        );
        // SAFETY: Data elements answer at once. A promise stays a value like any other.
        value = read as Item;
      } catch (error) {
        logger.error(
          `Failed to execute data element module ${definition.modulePath} for data element ${name}. ${String(error)}`
        );
        return;
      }
      if (definition.storageDuration) {
        value = remember(name, definition.storageDuration, value);
      }
      value ??= definition.defaultValue ?? value;
      if (isWord(value)) {
        const text = definition.cleanText ? cleanText(value) : value;
        return definition.forceLowerCase ? text.toLowerCase() : text;
      }
      return value;
    },

    getVar(name: string, event?: RuleEvent): Item {
      if (definitionOf(name)) {
        return values.getDataElementValue(name, event);
      }
      const [first = "", ...rest] = name.split(".");
      if (first === "this") {
        return event && follow(event.element, rest, true);
      }
      if (first === "event") {
        return event && follow(event, rest);
      }
      if (first === "target") {
        return event && follow(event.target, rest);
      }
      return follow(variables[first], rest);
    },

    replaceIn(given: Item, event?: RuleEvent): Item {
      if (isWord(given)) {
        const whole = /^%(?<name>[^%]+)%$/u.exec(given)?.groups?.name;
        return whole
          ? values.tokenValue(given, whole, event)
          : given.replaceAll(/%(?<name>.+?)%/gu, (token, name: string) =>
              String(values.tokenValue(token, name, event))
            );
      }
      if (isList(given)) {
        return given.map((item) => values.replaceIn(item, event));
      }
      return isThing(given)
        ? Object.fromEntries(
            Object.entries(given).map(([name, item]) => [
              name,
              values.replaceIn(item, event),
            ])
          )
        : given;
    },

    /** Fill in tokens everywhere in a value. A value that is one token keeps its type. */
    replaceTokens<Given extends Item>(given: Given, event?: RuleEvent): Given {
      if (reading.length > deepest) {
        logger.error(
          `Data element circular reference detected: ${reading.join(" -> ")}`
        );
        return given;
      }
      // SAFETY: Tokens only change values inside the same structure.
      return values.replaceIn(given, event) as Given;
    },

    setVar(name: string | Items, value?: Item) {
      if (isWord(name)) {
        variables[name] = value;
      } else {
        Object.assign(variables, itemsOf(name));
      }
    },

    tokenValue(token: string, name: string, event?: RuleEvent): Item {
      const [first = ""] = name.split(".");
      const known =
        definitionOf(name) ||
        eventNames.has(first) ||
        Object.hasOwn(variables, first);
      if (!known) {
        return token;
      }
      reading.push(name);
      const value = values.getVar(name, event);
      reading.pop();
      return emptyForMissing ? (value ?? "") : value;
    },
  };
  return values;
};
export type SatelliteValues = ReturnType<typeof createValues>;
