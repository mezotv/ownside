import { compact, fieldsOf, isText, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { hexHash } from "./hashing.js";
import type { BehaviorEvent } from "./records.js";
import type { Runtime } from "./runtime.js";
import { cookieNames, rawCookie, setCookie } from "./visitor-cookies.js";
import { writeData } from "./visitor-data.js";

const limit = 1000;
const sessionLength = 1_800_000;
const sameSession = (first: number, second: number) =>
  Math.abs(first - second) < sessionLength;

const pair = (key: string, value: Value) =>
  `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`;
const hashOf = (event: BehaviorEvent) => {
  const { c: category, n: name, o: tags = {}, r: revenue, y: type } = event;
  const parts = [pair("n", name), pair("y", type)];
  if (category) {
    parts.push(pair("c", category));
  }
  if (revenue) {
    parts.push(pair("r", revenue));
  }
  const keys = Object.keys(tags).toSorted();
  return hexHash(
    [...parts, ...keys.map((key) => pair(key, tags[key]))].join("&")
  );
};

interface EventGroup extends Fields {
  tb: number;
  ts: Value[];
}
/** Group equal events, so that only their times repeat. */
const serialize = (events: BehaviorEvent[]) => {
  const groups = new Map<string, EventGroup>();
  for (const [index, event] of events.entries()) {
    const { s: _session, si: _index, t: time, ...base } = event;
    const key = JSON.stringify([base.n, base.y, base.c, base.r, base.o]);
    const group: EventGroup = groups.get(key) ?? {
      eb: base,
      h: hashOf(event),
      tb: time,
      ts: [],
    };
    group.ts.push({ d: time - group.tb, i: index });
    groups.set(key, group);
  }
  return [...groups.values()];
};
const toEvent = (value: Value, time: number): BehaviorEvent => {
  const base = fieldsOf(value);
  const { c: category, n: name, o: tags, r: revenue, y: type } = base;
  return {
    n: String(name),
    t: time,
    y: String(type),
    ...(isText(category) && category.trim() ? { c: category } : undefined),
    ...(Object.keys(fieldsOf(tags)).length ? { o: fieldsOf(tags) } : undefined),
    ...(revenue === undefined ? undefined : { r: revenue }),
  };
};
export const deserialize = (value: Value) => {
  const events: BehaviorEvent[] = [];
  for (const item of listOf(value)) {
    const group = fieldsOf(item);
    if (!("eb" in group)) {
      events.push(toEvent(group, Number(group["t"])));
      continue;
    }
    for (const entry of listOf(group["ts"])) {
      const { d: delta, i: index } = fieldsOf(entry);
      events[Number(index)] = toEvent(
        group["eb"],
        Number(group["tb"]) + Number(delta)
      );
    }
  }
  return events.filter(Boolean);
};

/** Number the sessions. The current one is 0 and older ones count up. */
const sessionize = (events: BehaviorEvent[]) => {
  let previous: BehaviorEvent | undefined;
  for (const event of events) {
    event.s =
      previous && sameSession(previous.t, event.t)
        ? (previous.s ?? previous.t)
        : event.t;
    previous = event;
  }
  let index = previous && Date.now() - previous.t > sessionLength ? 1 : 0;
  let next: BehaviorEvent | undefined;
  for (const event of events.toReversed()) {
    if (next && !sameSession(next.t, event.t)) {
      index += 1;
    }
    event.si = index;
    next = event;
  }
};

const save = (runtime: Runtime, part: "events" | "queue") => {
  const name = part === "events" ? "events" : "event_queue";
  const text = JSON.stringify(serialize(runtime.behavior[part]));
  writeData(runtime, name, text);
};
const settle = (runtime: Runtime) => {
  const { behavior } = runtime;
  if (behavior.queue.length) {
    behavior.events = [...behavior.events, ...behavior.queue].slice(-limit);
    behavior.queue = [];
    sessionize(behavior.events);
    save(runtime, "events");
    save(runtime, "queue");
  }
  return behavior.events;
};

export const loadBehavior = (runtime: Runtime, events: Value, queue: Value) => {
  const { behavior } = runtime;
  if (behavior.loaded) {
    return;
  }
  behavior.events = deserialize(events);
  behavior.queue = deserialize(queue);
  settle(runtime);
  sessionize(behavior.events);
  behavior.last = behavior.events.at(-1);
  behavior.loaded = true;
};
export const setForeign = (
  runtime: Runtime,
  name: "event_queue" | "events",
  key: string,
  events: BehaviorEvent[]
) => {
  const { behavior } = runtime;
  const target = name === "events" ? behavior.foreign : behavior.foreignQueues;
  target[key] = events;
};

const markSession = (runtime: Runtime, time: number) => {
  const previous = Number(rawCookie(cookieNames.session));
  if (previous === 0) {
    return;
  }
  const next = previous && !sameSession(time, previous) ? 0 : time;
  try {
    setCookie(runtime, cookieNames.session, String(next), { encoded: true });
  } catch {
    runtime.log.error("Unable to set the session cookie");
  }
};

export interface NewEvent {
  category?: string | undefined;
  name: string;
  revenue?: Value;
  tags?: Fields | undefined;
  type: string;
}
export const addEvent = (runtime: Runtime, event: NewEvent) => {
  const { behavior } = runtime;
  const time = Date.now();
  const base = compact({
    c: event.category || "other",
    n: event.name,
    o: event.tags,
    r: event.revenue || undefined,
    y: event.type || "default",
  });
  const added = toEvent(base, time);
  const { last } = behavior;
  const continues = last && sameSession(last.t, time);
  added.s = continues ? (last.s ?? last.t) : time;
  added.si = 0;
  if (last && !continues) {
    for (const older of [...behavior.events, ...behavior.queue]) {
      older.si = (older.si ?? 0) + 1;
    }
  }
  behavior.last = added;
  behavior.queue = [...behavior.queue, added];
  save(runtime, "queue");
  markSession(runtime, time);
};

export const eventCount = ({ behavior }: Runtime) =>
  behavior.events.length + behavior.queue.length;
/** The visitor's last 1000 events on every origin, oldest first. */
export const behaviorEvents = (runtime: Runtime) => {
  const { foreign, foreignQueues } = runtime.behavior;
  const lists = [...Object.values(foreign), ...Object.values(foreignQueues)];
  const events = [...settle(runtime), ...lists.flat()].toSorted(
    (first, second) => first.t - second.t
  );
  sessionize(events);
  return events.slice(-limit);
};

/** Count recent events for the bandit's behavior features. */
export const behaviorCounts = (
  attributes: {
    featureName: string;
    id: string;
    vbaKind?: string | undefined;
    vbaWindow: number;
  }[],
  events: BehaviorEvent[]
) => {
  const now = Date.now();
  return attributes
    .filter(
      ({ featureName, vbaWindow }) =>
        featureName && Number.isInteger(vbaWindow) && vbaWindow > 0
    )
    .map(({ featureName, id, vbaKind, vbaWindow }) => ({
      id: featureName,
      type: "visitor_behavior_attribute",
      value: events.filter(
        ({ n: name, t: time, y: type }) =>
          name === id &&
          (!vbaKind || type === vbaKind) &&
          time > now - vbaWindow * 86_400_000 &&
          time <= now
      ).length,
    }));
};
