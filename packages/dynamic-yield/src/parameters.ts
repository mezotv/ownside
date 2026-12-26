import { cookieEntries } from "@ownside/core/cookies";
import {
  fieldsOf,
  isFields,
  isText,
  listOf,
  parseFields,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { unescapeText } from "./escapes.js";
import { productInterest } from "./product-interest.js";
import type { Runtime } from "./runtime.js";
import type { SmartObject, Variation } from "./site.js";
import { queryValue } from "./urls.js";

type Kind = "css" | "html" | "js";
const groups = new Set([
  "html",
  "css",
  "js",
  "customClass",
  "htmlCodeBefore",
  "htmlCodeAfter",
]);
const missing = "-NA-";
const defaultLanguage = "DEFAULT_LANGUAGE";
const decode = (value: Value) => {
  const text = isText(value) ? value : "";
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};
export const decodeText = decode;
/** Read a field that holds URI encoded JSON. */
export const decodeFields = (value: Value) => parseFields(decode(value)) ?? {};

/** Choose the text for the language of the page. */
const translate = (parameter: Value, language: string): Value => {
  const { translations } = fieldsOf(parameter);
  if (!isFields(translations)) {
    return parameter;
  }
  if (translations[language] !== undefined) {
    return translations[language];
  }
  const match = Object.keys(translations)
    .toSorted()
    .toReversed()
    .find(
      (key) =>
        key !== defaultLanguage &&
        language.toLowerCase().startsWith(key.toLowerCase())
    );
  return translations[match ?? defaultLanguage] ?? parameter;
};

const periods = new Map([
  ["day", "daily"],
  ["daily", "daily"],
  ["monthly", "monthly"],
  ["twoDays", "twoDays"],
  ["twoWeeks", "twoWeeks"],
]);
const periodFor = (resolution: Value) => {
  const { id, name } = fieldsOf(resolution);
  const found = [resolution, id, name]
    .map((item) => periods.get(String(item)))
    .find(Boolean);
  return found ?? "weekly";
};
const cookieValue = (name: string) =>
  cookieEntries().find(([key]) => key === name)?.[1];
const escaped = (text: string) =>
  text.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`);

/** Escapes that both JavaScript and JSON read. */
const escapeUnits = (found: string) =>
  Array.from({ length: found.length }, (_item, index) => {
    // oxlint-disable-next-line unicorn/prefer-code-point -- The escapes cover UTF-16 units.
    const code = found.charCodeAt(index).toString(16);
    return String.raw`\u${code.padStart(4, "0")}`;
  }).join("");
const entities = new Map([
  ['"', "&quot;"],
  ["&", "&amp;"],
  ["'", "&#39;"],
  ["<", "&lt;"],
  [">", "&gt;"],
]);
/**
 * Write a value of the address or of a cookie so that it stays text. Anyone can
 * write a link, so its values must not end the text that a template puts them in.
 */
const asPlainText = (group: string, value: string) => {
  if (group === "js") {
    return value.replaceAll(/[^\w %+,./:~-]/gu, escapeUnits);
  }
  if (group === "css") {
    return value.replaceAll(
      /[^\w #%+,./:~-]/gu,
      (found) => `\\${(found.codePointAt(0) ?? 0).toString(16)} `
    );
  }
  return group === "customClass"
    ? value
    : value.replaceAll(/["&'<>]/gu, (found) => entities.get(found) ?? "");
};

/** Fill in what the account configured for each variation. */
export const createParameters = (runtime: Runtime) => {
  const { data, hooks, state } = runtime;
  const remote = new Map<string, string>();
  const evaluated = new Map<string, Value>();

  const readField = (field: Fields, group: string): Value => {
    const key = String(field.key ?? "");
    switch (field.type) {
      case "evaluator-value": {
        return evaluated.get(key);
      }
      case "url-param-value": {
        return asPlainText(group, queryValue(key, location.href) ?? "") || null;
      }
      case "cookie-value": {
        const value = cookieValue(key);
        return value && asPlainText(group, value);
      }
      case "city":
      case "country":
      case "state": {
        return fieldsOf(state.geoFields)[field.type] || missing;
      }
      default: {
        return undefined;
      }
    }
  };
  /** Replace the `$dy$<<<...>>>` fields with what is known of the visitor. */
  const fillFields = (text: string, group: string) =>
    text.replaceAll(/\$dy\$<<<(?<json>.*?)>>>/gu, (_match, json: string) => {
      const field = parseFields(json) ?? {};
      if (field.type === "views_number" || field.type === "purchases_number") {
        return String(
          productInterest(
            state,
            field.type === "views_number" ? "view" : "purchase",
            periodFor(field.resolution),
            field.location
          )
        );
      }
      const value = readField(field, group);
      return value === undefined || value === null
        ? String(field.fallback ?? missing)
        : `${String(field.before_txt || "")}${String(value)}${String(field.after_txt || "")}`;
    });

  /** Names that every template may use without configuring them. */
  const systemValue = (
    name: string,
    campaign: string,
    object: SmartObject,
    variation: string
  ): Value => {
    switch (name) {
      case "dyTagName": {
        return String(data.otags?.[campaign]?.displayName ?? "");
      }
      case "dyTagId": {
        return campaign;
      }
      case "dyObjectWidth": {
        return object.width || 0;
      }
      case "dyObjectHeight": {
        return object.height || 0;
      }
      case "dyExperienceName": {
        return decode(object.name);
      }
      case "dyExperienceId": {
        return object.id;
      }
      case "dyVariationName": {
        return decode(object.variations[variation]?.name);
      }
      case "dyVariationId": {
        return variation;
      }
      default: {
        return undefined;
      }
    }
  };

  /** Prepare the values of one variation for its code. */
  const forVariation = (
    campaign: string,
    object: SmartObject,
    variation: string,
    encoded: Value
  ) => {
    const configured = decodeFields(encoded);
    const language = runtime.context()?.lng ?? "";
    const values = (group: string) =>
      groups.has(group)
        ? Object.entries(fieldsOf(configured[group])).map(
            ([name, parameter]) => {
              const known = systemValue(name, campaign, object, variation);
              const given = known || known === 0 ? known : undefined;
              const { value } = fieldsOf(translate(parameter, language));
              const plain =
                remote.get(`${group}|${name}`) ||
                fillFields(
                  given === undefined
                    ? unescapeText(String(value ?? ""))
                    : String(given),
                  group
                );
              return [name, plain] as const;
            }
          )
        : [];
    return {
      fill(group: string, code: Value) {
        let text = decode(code);
        for (const [name, value] of values(group)) {
          text = text.replaceAll(
            new RegExp(
              String.raw`\$(?:ext|img|image|select|unique|)\{\s*${escaped(name)}(?:\s*,\s*(?:\d+|\{[^}]+\})\s*)?\s*\}`,
              "gu"
            ),
            () => value
          );
        }
        return text;
      },
      values: (group: string) => Object.fromEntries(values(group)),
    };
  };

  return {
    fillFields,
    forVariation,
    /** Ask for the values of evaluators that a variation shows. */
    async prepare(variations: Variation[]) {
      const keys = new Set<string>();
      for (const { params } of variations) {
        const fields = decode(params).matchAll(/\$dy\$<<<(?<json>.*?)>>>/gu);
        for (const { groups: found } of fields) {
          const field =
            parseFields((found?.json ?? "").replaceAll(String.raw`\"`, '"')) ??
            {};
          if (field.type === "evaluator-value") {
            keys.add(String(field.key));
          }
        }
      }
      await Promise.all(
        [...keys].map(async (id) => {
          try {
            evaluated.set(id, await hooks.evaluate?.({ code: "", id }));
          } catch (error) {
            hooks.onError?.(`evaluator ${id}`, String(error));
          }
        })
      );
    },
    setRemote(kind: Kind, name: string, value: Value) {
      remote.set(`${kind}|${name}`, String(value));
    },
    /** Take a list of `{paramName, paramValue, paramType}`. */
    setRemoteList(items: Value) {
      for (const item of listOf(items)) {
        const { paramName, paramType, paramValue } = fieldsOf(item);
        for (const kind of ["html", "css", "js"] as const) {
          if (
            paramName !== undefined &&
            (paramType === undefined || paramType === kind)
          ) {
            remote.set(`${kind}|${String(paramName)}`, String(paramValue));
          }
        }
      }
    },
  };
};
export type Parameters = ReturnType<typeof createParameters>;
