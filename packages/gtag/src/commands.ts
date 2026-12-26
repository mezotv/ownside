import { isCallable } from "@ownside/core/callable";
import {
  isFields,
  isNumber,
  isPresent,
  isText,
  listOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { ConsentDefaults } from "./consent.js";
import type { ReceiveNumber } from "./event.js";
import { developerPrefix } from "./names.js";
import { plainFields, plainValue, textOfValue } from "./values.js";
import type { GtagCallback, GtagParameters, GtagValue } from "./values.js";

export type Command =
  | {
      container?: string;
      fields: Fields;
      id: string;
      receiveNumber?: ReceiveNumber;
      type: "config";
    }
  | { settings: ConsentDefaults; type: "default" | "update" }
  | {
      callback?: GtagCallback;
      container?: string;
      fields: Fields;
      name: string;
      /** Send the contact details of the event and nothing else. */
      onlyContacts?: boolean;
      timeout?: number;
      type: "event";
      usage?: readonly number[];
    }
  | { callback: GtagCallback; id: string; name: string; type: "get" }
  | { type: "js" }
  | { container: string; fields: Fields; type: "linker" }
  | { fields: Fields; type: "set" };

/** Merge records and everything inside them. Other values replace each other. */
export const mergeFields = (base: Fields, added: Fields): Fields => {
  const merged = { ...base };
  for (const [name, value] of Object.entries(added)) {
    const current = merged[name];
    if (isFields(value) && isFields(current)) {
      merged[name] = mergeFields(current, value);
    } else if (value !== undefined) {
      merged[name] = value;
    }
  }
  return merged;
};

/** Pages write developer IDs as one dotted name. Hits read them from a record. */
const withDevelopers = (fields: Fields): Fields => {
  const developers: Fields = {};
  const others: Fields = {};
  for (const [name, value] of Object.entries(fields)) {
    if (name.startsWith(developerPrefix)) {
      developers[name.slice(developerPrefix.length)] = value;
    } else {
      others[name] = value;
    }
  }
  return Object.keys(developers).length > 0
    ? mergeFields(others, { developer_id: developers })
    : others;
};

const isRecord = (value: GtagValue): value is GtagParameters =>
  Object.prototype.toString.call(value) === "[object Object]";
const nameOf = (value: GtagValue) => {
  const name = plainValue(value);
  return isText(name) ? name.trim() : "";
};
/** The parameters of a command. Undefined when the page passes something else. */
const parametersOf = (values: readonly GtagValue[]) => {
  const [given] = values.slice(2);
  if (values.length > 3 || (isPresent(given) && !isRecord(given))) {
    return;
  }
  return given === null ? undefined : (given ?? {});
};

export const consentSettings = (input: Fields): ConsentDefaults => {
  const { region, wait_for_update: wait, ...signals } = input;
  const regions = isPresent(region) ? [region, ...listOf(region)] : [];
  const settings: ConsentDefaults = {
    regions: regions.flatMap((name) => (isText(name) && name ? name : [])),
    settings: Object.fromEntries(
      Object.entries(signals).map(([name, value]) => [name, textOfValue(value)])
    ),
  };
  const delay = Number(wait);
  return delay > 0 ? { ...settings, waitForUpdate: delay } : settings;
};

type Parse = (values: readonly GtagValue[]) => Command | undefined;

const parseConfig: Parse = (values) => {
  const id = nameOf(values[1]);
  const parameters = parametersOf(values);
  if (id && parameters) {
    const { event_callback: _callback, ...fields } = parameters;
    const { phone_conversion_callback: receive } = parameters;
    const command: Command = {
      fields: withDevelopers(plainFields(fields)),
      id,
      type: "config",
    };
    return isCallable(receive)
      ? {
          ...command,
          // SAFETY: The page chose the parameters of its own callback.
          receiveNumber: receive as ReceiveNumber,
        }
      : command;
  }
};

const parseEvent: Parse = (values) => {
  const [, given] = values;
  const name = plainValue(given);
  const parameters = parametersOf(values);
  if (!isText(name) || !parameters) {
    return;
  }
  const { event_callback: callback, ...fields } = parameters;
  const command: Command = {
    fields: withDevelopers(plainFields(fields)),
    name,
    type: "event",
  };
  if (isCallable(callback)) {
    command.callback = callback;
  }
  const { event_timeout: timeout } = command.fields;
  if (isNumber(timeout) && timeout > 0) {
    command.timeout = timeout;
  }
  return command;
};

const parseConsent: Parse = (values) => {
  const [, kind, settings] = values;
  if (
    values.length === 3 &&
    (kind === "default" || kind === "update") &&
    isRecord(settings)
  ) {
    return { settings: consentSettings(plainFields(settings)), type: kind };
  }
};

const parseGet: Parse = (values) => {
  const [, id, name, callback] = values;
  if (values.length === 4 && isCallable(callback)) {
    return { callback, id: nameOf(id), name: nameOf(name), type: "get" };
  }
};

const parseSet: Parse = (values) => {
  const [, first, second] = values;
  if (values.length === 2 && isRecord(first)) {
    return { fields: withDevelopers(plainFields(first)), type: "set" };
  }
  const name = nameOf(first);
  if (values.length === 3 && name) {
    const value: Value = plainValue(second);
    return { fields: withDevelopers({ [name]: value }), type: "set" };
  }
};

const parsers = new Map<string, Parse>([
  ["config", parseConfig],
  ["consent", parseConsent],
  ["event", parseEvent],
  ["get", parseGet],
  ["js", () => ({ type: "js" })],
  ["set", parseSet],
]);

/** Read one call of gtag(). Undefined when the original would ignore it as well. */
export const parseCommand = (
  values: readonly GtagValue[]
): Command | undefined => parsers.get(nameOf(values[0]))?.(values);
