import type { Fields } from "@ownside/core/values";

import { valueOf } from "./event.js";
import type { TagEvent } from "./event.js";
import { settingNames } from "./names.js";
import { applies, assigned } from "./rules.js";
import type { CreatedEvent, ModifiedEvent } from "./rules.js";
import type { AnalyticsSettings } from "./settings.js";

const modify = (
  event: TagEvent,
  { name, remove, set }: ModifiedEvent
): TagEvent => {
  const removed = new Set(remove);
  const assignments = assigned(set, (field) => valueOf(event, field));
  const entries = Object.entries({ ...event.fields, ...assignments });
  // The rule also removes what earlier commands gave the event, but no settings.
  const inherited = (fields: Fields): Fields =>
    Object.fromEntries(
      Object.entries(fields).filter(
        ([key]) => !removed.has(key) || settingNames.has(key)
      )
    );
  return {
    ...event,
    config: inherited(event.config),
    fields: Object.fromEntries(entries.filter(([key]) => !removed.has(key))),
    name: name ?? event.name,
    shared: inherited(event.shared),
  };
};

const create = (event: TagEvent, rule: CreatedEvent): TagEvent => {
  const copied = rule.copyParameters ? event.fields : {};
  const assignments = assigned(rule.set, (field) => valueOf(event, field));
  return {
    ...event,
    fields: { ...copied, ...assignments },
    name: rule.name,
    origin: "created",
  };
};

/** Apply the rules of a property. A created event cannot create another one. */
export const applyRules = (
  source: TagEvent,
  {
    createdEvents = [],
    modifiedEvents = [],
  }: Pick<AnalyticsSettings, "createdEvents" | "modifiedEvents">
) => {
  let event = source;
  let modified = false;
  for (const rule of modifiedEvents) {
    const { name } = event;
    const current = event;
    if (applies(rule, name, (field) => valueOf(current, field))) {
      event = modify(event, rule);
      modified = true;
    }
  }
  const { name } = event;
  const result = event;
  const created = createdEvents
    .filter((rule) => applies(rule, name, (field) => valueOf(result, field)))
    .map((rule) => create(result, rule));
  return { created, event: result, modified };
};
