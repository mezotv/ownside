import { isFields, isLegacy, isText } from "./fields.js";
import type { UetFields, UetValue } from "./types.js";

export type Command =
  | { verb: "event"; action: string; fields: UetFields; legacy: boolean }
  | { verb: "set"; fields: UetFields }
  | { verb: "consent" | "config"; topic: string; fields: UetFields };

/** Commands that apply before the first event, whatever their queue position. */
export const isEarly = ({ verb }: Command) => verb !== "event";

export const legacyEvent = (fields: UetFields): Command => ({
  action: "",
  fields,
  legacy: true,
  verb: "event",
});
const settings = new Set(["config", "consent"]);

/** Read one `uetq.push(...)` call. */
export const parseCall = (args: readonly UetValue[]): Command | undefined => {
  const [verb, topic, value] = args;
  if (args.length === 1) {
    if (verb === "pageLoad") {
      return {
        action: "page_view",
        fields: {},
        legacy: true,
        verb: "event",
      };
    }
    const entry = Array.isArray(verb) ? verb[0] : verb;
    if (Array.isArray(verb) && !verb.length) {
      return;
    }
    return legacyEvent(isFields(entry) ? entry : {});
  }
  if (verb === "set") {
    return isFields(topic) ? { fields: topic, verb } : undefined;
  }
  if (topic === undefined || topic === null) {
    return;
  }
  const fields = isFields(value) ? value : undefined;
  if (verb === "event") {
    return value && !fields
      ? undefined
      : { action: String(topic), fields: fields ?? {}, legacy: false, verb };
  }
  return fields && (verb === "consent" || verb === "config")
    ? { fields, topic: String(topic), verb }
    : undefined;
};

/**
 * Read a stub array. `push("event", "name", {})` on an array leaves three flat
 * entries, so commands are found again by their verbs.
 */
export const parseStub = (entries: readonly UetValue[]) => {
  const commands: Command[] = [];
  let verb: string | undefined;
  let topic: string | undefined;
  const add = (...args: UetValue[]) => {
    const command = parseCall(args);
    if (command) {
      commands.push(command);
    }
  };
  const close = () => {
    if (verb === "event" && topic !== undefined) {
      add(verb, topic, {});
    }
    verb = undefined;
    topic = undefined;
  };
  const word = (text: string) => {
    if (topic !== undefined) {
      close();
    }
    if (verb !== undefined) {
      topic = text;
    } else if (text === "event" || text === "set" || settings.has(text)) {
      verb = text;
    }
  };
  const object = (fields: UetFields) => {
    if (verb === "set") {
      add(verb, fields);
    } else if (verb === "event" && topic !== undefined && isLegacy(fields)) {
      add(verb, topic, {});
      add(fields);
    } else if (verb !== undefined && topic !== undefined) {
      add(verb, topic, fields);
    } else if (verb === undefined) {
      add(fields);
    }
    verb = undefined;
    topic = undefined;
  };
  for (const entry of entries) {
    if (isText(entry)) {
      word(entry);
    } else if (isFields(entry)) {
      object(entry);
    } else if (Array.isArray(entry)) {
      object(isFields(entry[0]) ? entry[0] : {});
    } else {
      verb = undefined;
      topic = undefined;
    }
  }
  close();
  return commands;
};
