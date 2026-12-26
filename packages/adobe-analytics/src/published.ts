import { replyText } from "@ownside/core/request";

import { isItems, isList, isProcedure, isWord, itemList } from "./items.js";
import type { Item, Items, Procedure } from "./items.js";
import { readLiteral } from "./literal.js";
import type { LiteralCode } from "./literal.js";
import type {
  Container,
  DataElement,
  Extension,
  RuleComponent,
} from "./satellite-types.js";
import type { ScriptHook } from "./satellite.js";

const assignment = /_satellite\s*\.\s*container\s*=\s*(?=\{)/u;
const kinds = ["events", "conditions", "actions"] as const;
const action = /^rules\..*\.actions\.\d+\.settings\.source$/u;
const condition = /^rules\..*\.conditions\.\d+\./u;

/** What a published library holds, without anything that would have to run. */
export interface PublishedProperty {
  /** Custom code by the place where the property holds it. */
  codes: ReadonlyMap<string, string>;
  container: Container;
  /** The same objects as in `container`, to read members by name. */
  members: Items;
}

const isComponent = (value: Item) =>
  isItems(value) &&
  isWord(value.modulePath) &&
  (value.settings === undefined || isItems(value.settings));
const isRule = (value: Item) =>
  isItems(value) &&
  isWord(value.id) &&
  isWord(value.name) &&
  kinds.every((kind) => {
    const list = value[kind];
    return list === undefined || (isList(list) && list.every(isComponent));
  });
const isRecordOf = (value: Item, check: (entry: Item) => boolean) =>
  value === undefined || (isItems(value) && Object.values(value).every(check));
/** The parts that the rule engine reads without a check of its own. */
const isContainer = (value: Item): value is Items =>
  isItems(value) &&
  isRecordOf(value.extensions, isItems) &&
  value.extensions !== undefined &&
  isRecordOf(value.dataElements, isComponent) &&
  ["buildInfo", "company", "environment", "property"].every((name) =>
    isRecordOf(value[name], () => true)
  ) &&
  (value.rules === undefined ||
    (isList(value.rules) && value.rules.every(isRule)));

/** Find the property in a published library. The library itself never runs. */
export const readProperty = (library: string): PublishedProperty => {
  const found = assignment.exec(library);
  if (!found) {
    throw new Error("the file does not contain a Tags property");
  }
  const { codes, value } = readLiteral(library, found.index + found[0].length);
  if (!isContainer(value)) {
    throw new Error("the property does not have the expected parts");
  }
  // SAFETY: The check above covers every part that the engine relies on.
  const container = value as Container;
  const nameOf = ({ path }: LiteralCode) => {
    const [part = "", index = "", ...rest] = path;
    const rule =
      part === "rules" ? container.rules?.[Number(index)] : undefined;
    return [part, rule?.id ?? index, ...rest].join(".");
  };
  return {
    codes: new Map(codes.map((entry) => [nameOf(entry), entry.code])),
    container,
    members: value,
  };
};

const componentsOf = (container: Container) => [
  ...Object.entries(container.dataElements ?? {}).map(
    ([name, component]): [string, DataElement | RuleComponent] => [
      `dataElements.${name}`,
      component,
    ]
  ),
  ...(container.rules ?? []).flatMap((rule) =>
    kinds.flatMap((kind) =>
      (rule[kind] ?? []).map(
        (component, index): [string, DataElement | RuleComponent] => [
          `rules.${rule.id}.${kind}.${index}`,
          component,
        ]
      )
    )
  ),
];
/** JavaScript that an action holds as text or as an address. */
const textCodes = (container: Container) =>
  componentsOf(container).flatMap(([name, { modulePath, settings = {} }]) =>
    modulePath.endsWith("/actions/customCode.js") &&
    settings.language !== "html" &&
    isWord(settings.source)
      ? [`${name}.settings.source`]
      : []
  );

/**
 * Put a value in the place that a name describes. Rule IDs, element names and module
 * paths can contain dots, so the longest member that fits wins.
 */
const place = (target: Item, name: string, value: Item): boolean => {
  if (isList(target) || isItems(target)) {
    // SAFETY: A list answers to its positions as a record does to its names.
    const members = target as Items;
    const parts = name.split(".");
    for (let count = parts.length; count > 0; count -= 1) {
      const key = parts.slice(0, count).join(".");
      if (Object.hasOwn(members, key)) {
        if (count === parts.length) {
          members[key] = value;
          return true;
        }
        if (place(members[key], parts.slice(count).join("."), value)) {
          return true;
        }
      }
    }
  }
  return false;
};

export interface PropertyParts {
  /** Extensions that this package or the application implements. */
  known: ReadonlySet<string>;
  functions: Record<string, Procedure>;
  onScript: ScriptHook;
}

/** Give custom code a function from the application, or hand its text over. */
export const prepareProperty = (
  { codes, container, members }: PublishedProperty,
  { functions, known, onScript }: PropertyParts
) => {
  const extensions = container.extensions ?? {};
  const used = new Set(
    componentsOf(container).map(([, { modulePath }]) => modulePath)
  );
  // Modules of extensions are code. The local extensions replace them.
  for (const [name, extension] of Object.entries(extensions)) {
    const { modules = {} } = extension;
    const kept: Extension["modules"] = {};
    for (const [path, module] of Object.entries(modules)) {
      const script = functions[`extensions.${name}.modules.${path}.script`];
      if (script || used.has(path)) {
        delete module.script;
        kept[path] = module;
      }
    }
    extension.modules = kept;
  }
  const parts: Items = {
    dataElements: members.dataElements,
    extensions: members.extensions,
    rules: Object.fromEntries(
      itemList(members.rules)
        .filter(isItems)
        .map((rule) => [String(rule.id), rule])
    ),
  };

  const missing = new Set(textCodes(container));
  for (const [name, code] of codes) {
    if (name.includes(".modules.")) {
      continue;
    }
    missing.add(name);
    const hand = async () => {
      await onScript({ attributes: {}, code, name });
    };
    const stand = () => {
      if (action.test(name)) {
        return hand();
      }
      void hand();
      if (condition.test(name)) {
        // An unanswered question must not pass, not even when a rule inverts it.
        throw new Error(`"${name}" needs a function.`);
      }
    };
    place(parts, name, stand);
  }
  const unknown: string[] = [];
  for (const [name, run] of Object.entries(functions)) {
    missing.delete(name);
    if (!isProcedure(run)) {
      continue;
    }
    const module = /^extensions\.(?<owner>.+?)\.modules\.(?<path>.+)\.script$/u;
    const { owner = "", path = "" } = module.exec(name)?.groups ?? {};
    const target = extensions[owner]?.modules?.[path];
    if (target) {
      // SAFETY: The application supplies a module script under this name.
      target.script = run as NonNullable<typeof target.script>;
    } else if (!place(parts, name, run)) {
      unknown.push(name);
    }
  }
  const absent = Object.entries(extensions)
    .filter(
      ([name, { modules }]) =>
        !known.has(name) &&
        !Object.values(modules ?? {}).some(({ script }) => script)
    )
    .map(([name]) => name);
  return { absent, missing: [...missing], unknown };
};

/** Libraries can take several megabytes. Longer ones are not read. */
const longestLibrary = 20_000_000;
/** Download the library as text. */
export const fetchProperty = async (address: string, signal: AbortSignal) => {
  const response = await fetch(address, { credentials: "omit", signal });
  if (!response.ok) {
    throw new Error(`the server answered with status ${response.status}`);
  }
  const library = await replyText(response, longestLibrary, signal);
  if (library === undefined) {
    throw new Error("the file is too large");
  }
  return readProperty(library);
};
