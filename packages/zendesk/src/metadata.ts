import { quietly } from "@ownside/core/async";
import {
  fieldsOf,
  isFields,
  isFlag,
  isNumber,
  isText,
  listOf,
  numberOf,
  parseValue,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Core } from "./core.js";
import type { Conversation } from "./records.js";
import { bodyOf } from "./wire.js";

const fieldPrefix = "zen:ticket_field:";
const tagsKey = "zen:ticket:tags";
const sizeLimit = 4096;
const tagLimit = 20;

type Plain = string | number | boolean;
const isPlain = (value: Value): value is Plain =>
  isText(value) || isNumber(value) || isFlag(value);

/** Metadata is one flat record of at most 4 KB. */
export const isMetadata = (value: Value): value is Fields =>
  isFields(value) &&
  Object.values(value).every(isPlain) &&
  new Blob([JSON.stringify(value)]).size <= sizeLimit;

const forbidden = /[¤£`´[\]{}()<>%&?+,;@!*\\$#='"\u{200B}\u{FEFF}\u{180E}\s]/u;
export const cleanTags = (values: readonly Value[]) =>
  values
    .filter(isText)
    .filter((tag) => tag.trim() !== "")
    .map((tag) => tag.replaceAll(" ", "_").toLowerCase())
    .filter((tag) => !forbidden.test(tag) && tag.length <= 255)
    .slice(0, tagLimit);

interface Rule {
  id: string;
  type: string;
  options: Set<string>;
  pattern?: string | undefined;
}
const ruleOf = (value: Value): Rule => {
  const data = fieldsOf(value);
  const id = numberOf(data.id) ?? textOf(data.id) ?? "";
  return {
    id: String(id),
    options: new Set(listOf(data.options).filter(isText)),
    pattern: textOf(data.regexp_for_validation),
    type: textOf(data.type) ?? "",
  };
};
const matches = (pattern: string | undefined, text: string) => {
  try {
    // oxlint-disable-next-line require-unicode-regexp -- The account wrote the pattern for a plain expression.
    return pattern === undefined || new RegExp(pattern).test(text);
  } catch {
    return false;
  }
};
const isDate = (text: string) =>
  /^\d{4}-\d{2}-\d{2}$/u.test(text) && !Number.isNaN(Date.parse(text));
const numberPatterns = new Map([
  ["decimal", /^[-+]?(?:\d+|\d*[.,]\d+)$/u],
  ["integer", /^[-+]?\d+$/u],
]);
const isChosen = ({ options, pattern, type }: Rule, text: string) =>
  (type === "tagger" && options.has(text)) ||
  (type === "date" && isDate(text)) ||
  (type === "regexp" && matches(pattern, text));
/** Return the value to send, or nothing when the field does not accept it. */
const accept = (rule: Rule, value: Value): Plain | undefined => {
  if (rule.type === "checkbox") {
    return isFlag(value) ? value : undefined;
  }
  if (rule.type === "multiselect") {
    const chosen = listOf(value)
      .filter(isText)
      .filter((item) => rule.options.has(item));
    return chosen.length ? chosen.join(",") : undefined;
  }
  const text = isNumber(value) ? String(value) : textOf(value);
  const digits = numberPatterns.get(rule.type);
  if (digits) {
    return text !== undefined && digits.test(text)
      ? (textOf(value) ?? numberOf(value))
      : undefined;
  }
  if (["date", "regexp", "tagger"].includes(rule.type)) {
    return text !== undefined && isChosen(rule, text) ? text : undefined;
  }
  return textOf(value);
};
const acceptAny = (value: Value) => (isPlain(value) ? value : undefined);

const trial = /^(?<app>[A-Za-z0-9-]{1,128})_(?<bot>[\w-]{1,128})$/u;
/** The app and bot that a developer tries through the address of the page. */
export const trialOf = (search: string): Fields => {
  const value = new URLSearchParams(search).get("extensionTest") ?? "";
  const { app, bot } = trial.exec(value)?.groups ?? {};
  return app && bot
    ? { "ai:agent:apps": app, "zen:ultimate:testbot": bot }
    : {};
};

const isOwned = (name: string) =>
  name === tagsKey || name.startsWith(fieldPrefix);

/** Ticket fields, tags and metadata that travel with a conversation. */
export const createMetadata = (core: Core) => {
  const { config, options, rest, signal, state } = core;
  let rules: Promise<Map<string, Rule> | undefined> | undefined;
  /** Metadata that another client changed after the page set its own. */
  const replaced = new WeakMap<Conversation, Fields>();

  const loadRules = async () => {
    const response = await fetch(
      `https://${config.host}/embeddable/messaging/custom_ticket_fields`,
      { signal }
    );
    const list = parseValue(await bodyOf(response, signal));
    if (!response.ok || !Array.isArray(list)) {
      return;
    }
    return new Map(list.map(ruleOf).map((rule) => [rule.id, rule]));
  };
  /** What the page set, in the form that the service stores. */
  const own = (): Fields => ({
    ...Object.fromEntries(
      [...state.fields].map(([id, value]) => [`${fieldPrefix}${id}`, value])
    ),
    ...(state.tags?.length && { [tagsKey]: state.tags.join(",") }),
    ...state.metadata,
    ...(options.extensionTest === true &&
      config.features.app_builder_ai_agent_apps === true &&
      trialOf(location.search)),
  });
  return {
    clear() {
      state.fields.clear();
      state.tags = undefined;
      state.metadata = undefined;
      state.userMetadata = undefined;
    },
    own,
    /** The service changed the metadata, so those values win until the next call. */
    replace(conversation: Conversation, metadata: Fields) {
      conversation.metadata = metadata;
      replaced.set(conversation, own());
    },
    async setFields(values: readonly Value[]) {
      rules ??= quietly(loadRules());
      const known = await rules;
      for (const entry of values) {
        const { id, value } = fieldsOf(entry);
        const name = String(textOf(id) ?? numberOf(id) ?? "");
        if (!name) {
          core.note("A conversation field needs an id and a value.");
          continue;
        }
        const rule = known?.get(name);
        if (known && !rule) {
          core.note(`Conversation field ${name} does not exist.`);
          continue;
        }
        const accepted = rule ? accept(rule, value) : acceptAny(value);
        if (accepted === undefined) {
          core.note(`Conversation field ${name} does not accept this value.`);
        } else {
          state.fields.set(name, accepted);
        }
      }
    },
    /** Save what the page set before the next message goes out. */
    async sync(conversation: Conversation) {
      const wanted = own();
      const before = replaced.get(conversation);
      if (
        Object.keys(wanted).length === 0 ||
        (before && JSON.stringify(before) === JSON.stringify(wanted))
      ) {
        return;
      }
      const kept = Object.fromEntries(
        Object.entries(conversation.metadata).filter(([name]) => !isOwned(name))
      );
      const next = { ...kept, ...wanted };
      const changed =
        Object.keys(next).length !==
          Object.keys(conversation.metadata).length ||
        Object.entries(next).some(
          ([name, value]) => conversation.metadata[name] !== value
        );
      if (!changed) {
        return;
      }
      const { describe } = core.identity;
      await rest.send({
        body: { client: describe(), metadata: next },
        method: "PUT",
        path: `/conversations/${conversation.id}`,
      });
      conversation.metadata = next;
    },
  };
};
export type Metadata = ReturnType<typeof createMetadata>;
