import { memberOf } from "@ownside/core/forms";
import { isPresent } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { findAll, parentOf } from "./dom.js";
import { attributeValue } from "./element-attributes.js";
import type { Engine } from "./engine.js";
import { fieldValue, shownValue, tidy } from "./field-values.js";
import { cleanProperties } from "./limits.js";
import { matchesHierarchy, matchesText } from "./selector-match.js";

/** Read a value from the page. Heap stores this as JavaScript text instead. */
export type SnapshotFunction = (event?: Event) => Value;
/** Properties to read from the page when an event happens, by name. */
export interface SnapshotDefinition {
  /** The attribute of the nearest element that matches the selector. */
  a?: Record<string, { attribute: string; target: string }>;
  /** Whether an element that matches the selector exists. */
  ex?: Record<string, string>;
  /** The value of the nearest form field. */
  f?: Record<string, string>;
  j?: Record<string, SnapshotFunction>;
  /** The text of the first element. */
  s?: Record<string, string>;
  st?: Record<string, SnapshotFunction>;
  /** The text of the nearest element. */
  t?: Record<string, string>;
}
type SnapshotKind = "change" | "click" | "pageview" | "submit";
/** Definitions by event, then by selector or by path of the page. */
export type SnapshotSettings = Partial<
  Record<SnapshotKind, Record<string, SnapshotDefinition>>
>;

const position = /(?<selector>.+):nth-of-type\((?<index>\d+)\)$/u;
const farthest = 50;
const simple = /^\w+(?:\.[-_\w][-_\w\d]+)*(?:#[-_\w][-_\w\d]+)?$/u;
const describeElement = (element: Element) => {
  const type = "type" in element ? String(memberOf(element, "type") ?? "") : "";
  const name = "name" in element ? String(memberOf(element, "name") ?? "") : "";
  const id = memberOf(element, "id");
  return [
    element.tagName.toLowerCase(),
    ...[...element.classList].map((item) => `.${item}`),
    ...(type && element.tagName !== "SELECT" ? [`[type="${type}"]`] : []),
    ...(name ? [`[name="${name}"]`] : []),
    ...(id && type !== "radio" && type !== "checkbox" ? [`#${id}`] : []),
  ].join("");
};
const siblings = (element: Element, selector: string) => {
  const parent = memberOf(element, "parentNode");
  const all = [...(parent ? memberOf(parent, "children") : [element])];
  const isLoose = !simple.test(selector);
  return all.filter(
    (item) =>
      item.matches(selector) && (isLoose || describeElement(item) === selector)
  );
};
/** Search around the target of an event and then around each of its ancestors. */
const nearest = (text: string, event?: Event) => {
  const parts = position.exec(text)?.groups;
  const selector = parts?.selector ?? text;
  const index = Number(parts?.index ?? 1);
  const target = event?.target;
  const candidates: (Element | null | undefined)[] = [];
  if (target instanceof Element) {
    let scope: Element | null = target;
    while (scope && candidates.length < farthest) {
      candidates.push((scope.shadowRoot ?? scope).querySelector(selector));
      scope = parentOf(scope);
    }
  } else {
    candidates.push(findAll(selector)[0]);
  }
  return candidates
    .map((first) => {
      const group = first ? siblings(first, selector) : [];
      return group.length === 1 ? group[0] : group[index - 1];
    })
    .find(Boolean);
};

type Entry<Item> = (value: Item) => Value;
const readAll = <Item>(
  engine: Engine,
  items: Record<string, Item> | undefined,
  read: Entry<Item>
) =>
  Object.entries(items ?? {}).flatMap(([name, item]): [string, Value][] => {
    try {
      const value = read(item);
      return value === undefined ? [] : [[name, value]];
    } catch (error) {
      engine.logger.warn(`Heap: could not read ${name}`, {
        reason: String(error),
      });
      return [];
    }
  });

/** Read the properties that a list of definitions describes. */
export const snapshotProperties = (
  engine: Engine,
  definitions: readonly SnapshotDefinition[] | undefined,
  event?: Event
): Fields => {
  const read = <Item>(
    choose: (
      definition: SnapshotDefinition
    ) => Record<string, Item> | undefined,
    value: Entry<Item>
  ) =>
    (definitions ?? []).flatMap((definition) =>
      readAll(engine, choose(definition), value)
    );
  const run = (task: SnapshotFunction) => tidy(task(event));
  const values = [
    ...read(
      ({ s: texts }) => texts,
      (selector) => {
        const [first] = findAll(selector);
        return first && tidy(shownValue(first));
      }
    ),
    ...read(
      ({ t: texts }) => texts,
      (selector) => {
        const element = nearest(selector, event);
        return element ? tidy(shownValue(element)) : null;
      }
    ),
    ...read(({ j: tasks }) => tasks, run),
    ...read(
      ({ f: fields }) => fields,
      (selector) => {
        const element = nearest(selector, event);
        return element ? tidy(fieldValue(element)) : "N/A";
      }
    ),
    ...read(
      ({ a: attributes }) => attributes,
      ({ attribute, target }) => {
        const element = nearest(target, event);
        return element
          ? attributeValue(engine, element, attribute, event)
          : "N/A";
      }
    ),
    ...read(
      ({ ex: elements }) => elements,
      (selector) => isPresent(nearest(selector, event))
    ),
    ...read(({ st: tasks }) => tasks, run),
  ];
  return cleanProperties(Object.fromEntries(values), engine.logger);
};

const isPath = (pattern: string, path: string) =>
  matchesText(pattern, path) || matchesText(pattern, encodeURIComponent(path));
/** Select the definitions for an element, or for a path with `pageview`. */
export const snapshotDefinitions = (
  { settings }: Engine,
  kind: string,
  target: string
) => {
  const known = new Map(Object.entries(settings.snapshots ?? {})).get(kind);
  return (
    known &&
    Object.entries(known)
      .filter(([pattern]) =>
        kind === "pageview"
          ? pattern !== "" && isPath(pattern, target)
          : matchesHierarchy(
              position.exec(pattern)?.groups?.selector ?? pattern,
              target
            )
      )
      .map(([, definition]) => definition)
  );
};
