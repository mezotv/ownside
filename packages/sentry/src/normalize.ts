import { isCallable } from "@ownside/core/callable";

import {
  objectOf,
  constructorName,
  functionName,
  inspect,
  isBoolean,
  isElement,
  isError,
  isEvent,
  isFinite,
  isPrimitive,
  isString,
  member,
} from "./detail.js";
import type { Detail, Loose } from "./detail.js";
import { describeElement } from "./elements.js";

const skipKey = Symbol.for("sentry.skipNormalization");
const depthKey = Symbol.for("sentry.overrideNormalizationDepth");
interface Hinted {
  [skipKey]?: boolean;
  [depthKey]?: number;
}

/** Mark a value that is already in its final form. */
export const skipNormalizing = (value: Loose) => {
  Object.defineProperty(value, skipKey, { value: true });
};

/** Reveal the parts of errors and events that enumeration does not show. */
export const expand = (value: Detail): Loose => {
  const own: Loose = { ...objectOf(value) };
  if (isError(value)) {
    const { message, name, stack } = value;
    return { message, name, stack, ...own };
  }
  if (isEvent(value)) {
    const { currentTarget, target, type } = value;
    const base: Loose = { currentTarget, target, type };
    const detail = member(value, "detail");
    if (detail) {
      base.detail = detail;
    }
    return { ...base, ...own };
  }
  return own;
};

const label = (value: Detail) => {
  if (value === inspect(globalThis)) {
    return "[Window]";
  }
  if (isCallable(value)) {
    return `[Function: ${functionName(value)}]`;
  }
  if (isPrimitive(value)) {
    return value?.constructor === BigInt
      ? `[BigInt: ${String(value)}]`
      : `[${String(value)}]`;
  }
  if ("document" in globalThis && value === document) {
    return "[Document]";
  }
  const name = constructorName(value) ?? "null prototype";
  if (isElement(value) && /^HTML\w*Element$/u.test(name)) {
    return `[HTMLElement: ${describeElement(value)}]`;
  }
  return `[object ${name}]`;
};

/** Describe any value in one line of text. */
export const summarize = (value: Detail) => {
  try {
    return label(value);
  } catch (error) {
    return `**non-serializable** (${String(error)})`;
  }
};

class Walk {
  readonly #breadth: number;
  readonly #open = new Set<Detail>();
  constructor(breadth: number) {
    this.#breadth = breadth;
  }

  visit(value: Detail, allowed: number): Detail {
    if (
      value === null ||
      value === undefined ||
      isString(value) ||
      isBoolean(value) ||
      isFinite(value)
    ) {
      return value;
    }
    const summary = summarize(value);
    if (!summary.startsWith("[object ")) {
      return summary;
    }
    const hints: Hinted = objectOf(value);
    if (hints[skipKey]) {
      return value;
    }
    const depth = hints[depthKey] ?? allowed;
    if (depth === 0) {
      return summary.replace("object ", "");
    }
    if (this.#open.has(value)) {
      return "[Circular ~]";
    }
    this.#open.add(value);
    const result = this.#children(value, depth - 1);
    this.#open.delete(value);
    return result;
  }

  #children(value: Detail, depth: number): Detail {
    const convert = member(value, "toJSON");
    if (isCallable(convert)) {
      try {
        const host: { toJSON: () => Detail } = objectOf(value);
        return this.visit(host.toJSON(), depth);
      } catch {
        // The page's converter failed, so read the properties instead.
      }
    }
    const entries = Array.isArray(value)
      ? value.map((item, index): [string, Detail] => [String(index), item])
      : Object.entries(expand(value));
    const kept = entries
      .slice(0, this.#breadth)
      .map(([key, item]): [string, Detail] => [key, this.visit(item, depth)]);
    const cut = entries[this.#breadth];
    if (cut) {
      kept.push([cut[0], "[MaxProperties ~]"]);
    }
    return Array.isArray(value)
      ? kept.map(([, item]) => item)
      : Object.fromEntries(kept);
  }
}

/** Copy a value into JSON data with bounded depth and breadth. */
export const normalize = (
  value: Detail,
  depth = 100,
  breadth = Infinity
): Detail => {
  try {
    return new Walk(breadth).visit(value, depth);
  } catch (error) {
    return { ERROR: `**non-serializable** (${String(error)})` };
  }
};

export const normalizeRecord = (
  value: Loose,
  depth: number,
  breadth?: number
): Loose => objectOf(normalize(value, depth, breadth));

export const byteLength = (text: string) =>
  new TextEncoder().encode(text).length;

/** Reduce the depth until the JSON text fits. */
export const normalizeToSize = (
  value: Detail,
  depth = 3,
  limit = 102_400
): Detail => {
  const result = normalize(value, depth);
  return depth > 0 && byteLength(JSON.stringify(result) ?? "") > limit
    ? normalizeToSize(value, depth - 1, limit)
    : result;
};

// oxlint-disable-next-line typescript/no-wrapper-object-types -- a template is a String object with members
export interface Template extends String {
  __sentry_template_string__: string;
  __sentry_template_values__: Detail[];
}
/** A message made by parameterize, which keeps its template and values. */
export const isTemplate = (value: Detail | Template): value is Template =>
  !isPrimitive(inspect(value)) &&
  member(inspect(value), "__sentry_template_string__") !== undefined &&
  member(inspect(value), "__sentry_template_values__") !== undefined;

/** Join console arguments the way a message shows them. */
export const joinArguments = (values: Detail[]) =>
  values
    .map((value) => {
      if (isPrimitive(value) || isTemplate(value)) {
        return String(value);
      }
      if (value instanceof Error) {
        return value.message ? `${value.name}: ${value.message}` : value.name;
      }
      return summarize(value);
    })
    .join(" ");

export const parameterize = (
  strings: TemplateStringsArray,
  ...values: Detail[]
): Template => {
  const cooked = strings.map((part, index) => part ?? strings.raw[index]);
  const text = objectOf<Template>(String.raw({ raw: cooked }, ...values));
  return Object.assign(text, {
    __sentry_template_string__: cooked
      .map((part) => part.replaceAll("%", "%%"))
      .join("%s"),
    __sentry_template_values__: values,
  });
};
