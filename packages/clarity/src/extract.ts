import { isFields, isText, parseFields } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import { Kind } from "./codes.js";
import type { Field } from "./codes.js";
import { hashText } from "./hash.js";
import type { Tree } from "./tree.js";

/** The page as its masking rules show it. Replies of the project get nothing else. */
export type ShownPage = Pick<Tree, "addressOf" | "textByHash" | "textOf">;

const valueLimit = 10_000;
const separator = "<SEP>";

interface Step {
  condition: string | undefined;
  list: boolean;
  name: string;
}
interface Rule {
  condition: string;
  /** Values that are reported again whenever they change. */
  repeats: boolean;
  sources: { key: number; read: () => Field }[];
}

const parsePath = (path: string) =>
  path.split(".").map((part): Step => {
    const [, name = part] = /^(?<name>[^[{]+)/u.exec(part) ?? [];
    return {
      condition: /\{(?<condition>[^}]*)\}/u.exec(part)?.[1],
      list: part.indexOf("[") > 0,
      name,
    };
  });

const globalValue = (name: string): Value => {
  const property = Object.getOwnPropertyDescriptor(window, name);
  return property?.get ? property.get.call(window) : property?.value;
};
const member = (value: Value, name: string) =>
  isFields(value) ? value[name] : undefined;
const satisfies = (value: Value, condition: string | undefined) => {
  if (!condition) {
    return true;
  }
  const [name = "", expected] = condition.split(":");
  const actual = member(value, name);
  return expected === undefined ? Boolean(actual) : String(actual) === expected;
};
/** Apply one path step to a value, then the rest to each match. */
const resolve = (value: Value, step: Step, rest: readonly Step[]): Value => {
  const follow = (item: Value) => {
    const [child, ...others] = rest;
    if (!child) {
      return item;
    }
    const next = member(item, child.name);
    return next ? resolve(next, child, others) : null;
  };
  if (Array.isArray(value)) {
    return value
      .filter((item) => satisfies(item, step.condition))
      .map(follow)
      .filter(Boolean);
  }
  return !step.list && satisfies(value, step.condition) ? follow(value) : null;
};

const readVariable = (path: string) => {
  const [first, ...rest] = parsePath(path);
  return () => {
    const value = first && globalValue(first.name);
    const found = first && value ? resolve(value, first, rest) : null;
    return found ? JSON.stringify(found).slice(0, valueLimit) : null;
  };
};
const readElements = (rule: string, page: ShownPage) => () => {
  const hashed = rule.startsWith("@");
  const nodes = document.querySelectorAll(hashed ? rule.slice(1) : rule);
  const text = Array.from(nodes, (node) =>
    node instanceof HTMLImageElement ? page.addressOf(node) : page.textOf(node)
  ).join(separator);
  return (hashed ? hashText(text) : text).slice(0, valueLimit);
};

/**
 * Read page values that the project asks for in upload replies. A rule names a
 * global variable (~), a node by its selector hash (!) or a CSS selector.
 */
export const createExtractor = () => {
  const rules = new Map<number, Rule>();
  const values = new Map<number, Map<number, Field>>();
  return {
    /** Add rules from a reply such as `1|.checkout {"0":"~cart.total"}`. */
    add(text: string, page: ShownPage) {
      const [, id = "", condition = "", json] =
        /^(?<id>\d+)(?:\|(?<condition>\S*))?(?: (?<json>.*))?$/su.exec(text) ??
        [];
      const fields = parseFields(json ?? "{}");
      if (!id || !fields) {
        return false;
      }
      const entries = Object.entries(fields).filter(
        (entry): entry is [string, string] => isText(entry[1])
      );
      const sources = entries.map(([name, rule]) => {
        const key = Number(name);
        if (rule.startsWith("~")) {
          return { key, read: readVariable(rule.slice(1)) };
        }
        return rule.startsWith("!")
          ? {
              key,
              read: () =>
                page.textByHash(rule.slice(1)).trim().slice(0, valueLimit),
            }
          : { key, read: readElements(rule, page) };
      });
      rules.set(Number(id), {
        condition,
        repeats: entries.some(([, rule]) => rule.startsWith("!")),
        sources,
      });
      return true;
    },
    /** Read every rule and return an event if there is something to report. */
    read(time: number) {
      const changed = new Set<number>();
      for (const [id, { condition, repeats, sources }] of rules) {
        if (!condition || document.querySelector(condition)) {
          for (const { key, read } of sources) {
            const value = read();
            // Leave out variables that do not exist.
            if (value !== null) {
              const stored = values.get(id) ?? new Map<number, Field>();
              const news = repeats && stored.get(key) !== value;
              if (news || !values.has(id)) {
                changed.add(id);
              }
              values.set(id, stored.set(key, value));
            }
          }
        }
      }
      return changed.size
        ? ([
            time,
            Kind.Extract,
            ...[...changed].flatMap((id) => [
              id,
              [...(values.get(id) ?? [])].flat(),
            ]),
          ] as const)
        : undefined;
    },
  };
};
export type Extractor = ReturnType<typeof createExtractor>;
