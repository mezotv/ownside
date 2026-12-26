import { fieldsOf, isFields, listOf, parseFields } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { fnvHex, valueAt } from "./data.js";
import type { Logger } from "./logger.js";
import type { Store } from "./storage.js";

const storageKey = "events";
const sizeLimit = 2 * 1024 * 1024;
const recordLimit = 1000;
const retentionDays = 30;

/** Identify an event by its members, whatever their order. */
export const eventKey = (event: Fields) =>
  fnvHex(
    Object.keys(event)
      .toSorted()
      .filter((name) => event[name] !== undefined)
      .filter((name) => event[name] !== null && event[name] !== "")
      .map((name) => `${name}:${String(event[name])}`)
      .join("")
  );

const timesOf = (record: Value) =>
  listOf(fieldsOf(record)["timestamps"]).map(Number);

const prune = (events: Fields): Fields => {
  const oldest = new Date();
  oldest.setDate(oldest.getDate() - retentionDays);
  const kept = Object.entries(events)
    .flatMap(([key, record]) => timesOf(record).map((time) => ({ key, time })))
    .filter(({ time }) => time >= oldest.getTime())
    .toSorted((left, right) => left.time - right.time)
    .slice(-recordLimit);
  const pruned: Record<string, { timestamps: number[] }> = {};
  for (const { key, time } of kept) {
    pruned[key] ??= { timestamps: [] };
    pruned[key].timestamps.push(time);
  }
  return pruned;
};

export const activityOf = (proposition: Value) =>
  valueAt(proposition, "scopeDetails.activity.id");

/** Remember what the visitor has seen and done, for rules that depend on it. */
export const createHistory = (initial: Store, logger: Logger) => {
  let store = initial;
  let events: Fields = {};
  const save = () => store.write(storageKey, JSON.stringify(events));
  const add = (event: Fields, onlyOnce = false) => {
    if (!event["eventType"] || !event["eventId"]) {
      return [];
    }
    const key = eventKey(event);
    if (onlyOnce && events[key]) {
      return [];
    }
    const time = Date.now();
    const timestamps = [...timesOf(events[key]), time].toSorted(
      (left, right) => left - right
    );
    events[key] = { timestamps };
    logger.info(
      "[Event History] Added event for",
      event,
      "with hash",
      key,
      "and timestamp",
      time
    );
    save();
    return timestamps;
  };
  return {
    add,
    /** Note the propositions that an event reports. */
    addReported(content: Fields) {
      const decisioning = valueAt(content, "xdm._experience.decisioning");
      if (!isFields(decisioning)) {
        return;
      }
      const counted = Object.entries(
        fieldsOf(decisioning["propositionEventType"])
      ).filter(([, count]) => count === 1);
      const action = fieldsOf(decisioning["propositionAction"])["id"];
      for (const [eventType] of counted) {
        for (const proposition of listOf(decisioning["propositions"])) {
          if (valueAt(proposition, "scopeDetails.decisionProvider") === "AJO") {
            add({ action, eventId: activityOf(proposition), eventType });
          }
        }
      }
    },
    /** When an event happened, or undefined if it never did. */
    times: (event: Fields) => {
      const record = events[eventKey(event)];
      return record ? timesOf(record) : undefined;
    },
    /** Continue with the events of another store. */
    use(next: Store) {
      store = next;
      const saved = store.read(storageKey);
      events = parseFields(saved) ?? {};
      if (saved && saved.length > sizeLimit) {
        events = prune(events);
        save();
      }
    },
  };
};
export type History = ReturnType<typeof createHistory>;
