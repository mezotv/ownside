import { copyValue, fieldsOf, isFields, isFlag } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { toDate, withDates } from "./dates.js";
import { describePage } from "./page.js";

export type EventType = "alias" | "group" | "identify" | "page" | "track";

const simplify = (text: string) =>
  text.replaceAll(/[^a-z0-9]+/giu, "").toLowerCase();
const findPath = (source: Value, path: string) => {
  let current = source;
  for (const part of path.split(".")) {
    const fields = fieldsOf(current);
    const key = Object.keys(fields).find(
      (name) => simplify(name) === simplify(part)
    );
    current = key === undefined ? undefined : fields[key];
  }
  return copyValue(current);
};

/** One event, as integrations and "invoke" listeners receive it. */
export class ClearbitEvent {
  readonly #fields: Fields;
  readonly #type: EventType;

  constructor(type: EventType, fields: Fields) {
    this.#type = type;
    this.#fields = {
      ...fieldsOf(withDates(copyValue(fields))),
      timestamp: "timestamp" in fields ? toDate(fields.timestamp) : new Date(),
    };
  }
  action() {
    return this.#type;
  }
  type() {
    return this.#type;
  }
  json(): Fields {
    return { ...copyValue(this.#fields), type: this.#type };
  }
  /** Read one field of the event. */
  field(name: string): Value {
    return copyValue(this.#fields[name]);
  }
  /** Read a dotted path. Case, spaces, dashes and underscores do not matter. */
  proxy(path: string): Value {
    return findPath(this.#fields, path);
  }
  anonymousId() {
    return this.field("anonymousId");
  }
  category() {
    return this.field("category");
  }
  context() {
    return fieldsOf(this.field("context"));
  }
  event() {
    return this.field("event");
  }
  groupId() {
    return this.field("groupId");
  }
  integrations() {
    return fieldsOf(this.field("integrations"));
  }
  name() {
    return this.field("name");
  }
  previousId() {
    return this.field("previousId");
  }
  properties(): Fields {
    const { category, name, properties } = this.#fields;
    const fields = fieldsOf(copyValue(properties));
    if (this.#type === "page" && category) {
      fields.category = category;
    }
    if (this.#type === "page" && name) {
      fields.name = name;
    }
    return fields;
  }
  timestamp() {
    return this.field("timestamp");
  }
  traits(): Fields {
    const { groupId, traits, userId } = this.#fields;
    const id = this.#type === "group" ? groupId : userId;
    const own =
      this.#type === "group" || this.#type === "identify"
        ? traits
        : this.context().traits;
    const fields = fieldsOf(copyValue(own));
    if (id) {
      fields.id = id;
    }
    return fields;
  }
  userId() {
    return this.field("userId");
  }
  /** Whether the event's options let this integration have it. */
  enabled(name: string) {
    const choices = this.integrations();
    const { [name]: own } = choices;
    if (Object.hasOwn(choices, name)) {
      return isFlag(own) ? own : true;
    }
    const all = findPath(choices, "all");
    return isFlag(all) ? all : true;
  }
}

const topLevel = new Set([
  "anonymousId",
  "context",
  "integrations",
  "timestamp",
]);

/** Sort a call's options into integration choices, event fields and context. */
export const buildEvent = (
  fields: Fields,
  options: Value,
  installed: string[]
): Fields => {
  const { providers, ...given } = fieldsOf(options);
  const names = new Set([
    "all",
    ...installed.map((name) => name.toLowerCase()),
  ]);
  const isIntegration = (key: string) => names.has(key.toLowerCase());
  const integrations = { ...fieldsOf(given.integrations) };
  const context = { ...fieldsOf(given.context) };
  const event: Fields = {};
  for (const [key, value] of Object.entries(given)) {
    if (isIntegration(key)) {
      integrations[key] = Object.hasOwn(integrations, key)
        ? integrations[key]
        : value;
    } else if (topLevel.has(key)) {
      event[key] = value;
    } else {
      context[key] = value;
    }
  }
  for (const [key, value] of Object.entries(fieldsOf(providers))) {
    const isSettled =
      isFields(integrations[key]) ||
      (Object.hasOwn(integrations, key) && isFlag(value));
    if (isIntegration(key) && !isSettled) {
      integrations[key] = value;
    }
  }
  const page = { ...describePage(), ...fieldsOf(context.page) };
  return {
    ...fields,
    ...event,
    context: { ...context, page },
    integrations,
  };
};
