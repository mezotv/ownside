import type { RecordedEvent } from "./encoder.js";
import {
  arrayOf,
  guarded,
  isPrimitive,
  isString,
  itemsOf,
  member,
  numericOf,
} from "./items.js";
import type { Item, Items } from "./items.js";
import { evaluate } from "./matching.js";
import type { Queue } from "./queue.js";
import type { MessageName } from "./schema.js";
import type { Session } from "./session.js";
import type { Sink } from "./sink.js";
import { readConditions, readDuration, readFilters } from "./triggers.js";
import type { Filter } from "./triggers.js";

export const mostMatches = 100;
const mostWaitingEnds = 1000;
const startPrefix = "startTrigger|";
const endPrefix = "endTrigger|";
export const edgeKey = (uuid: string, edge: "end" | "start") =>
  `${edge === "end" ? endPrefix : startPrefix}${uuid}`;

const filtered = new Set<MessageName>([
  "CustomEvent",
  "Identify",
  "browser.NavigationEvent",
  "core.Exception",
  "core.LogEvent",
  "filter.VisibleElement",
  "network.RequestEvent",
  "network.ResponseEvent",
  "redux.ReduxAction",
]);
const activity = new Set<MessageName>([
  "browser.InputChangeEvent",
  "browser.InputEvent",
  "browser.MouseEvent",
  "browser.NavigationEvent",
  "browser.ScrollEvent",
]);

const pick = (body: Item, paths: readonly string[]) => {
  const parsed = isString(body)
    ? guarded((): Item => JSON.parse(body || "{}"))
    : body;
  const picked: Items = {};
  for (const path of paths) {
    let value = parsed;
    for (const name of path.split(".")) {
      value = value ? member(value, name) : value;
    }
    if (value !== null && value !== undefined && isPrimitive(value)) {
      picked[path] = value;
    }
  }
  return picked;
};
const readCounts = (stored: Item) =>
  new Map(
    Object.entries(itemsOf(stored)).flatMap(([uuid, count]) => {
      const value = numericOf(count);
      return value === undefined ? [] : [[uuid, value] as const];
    })
  );
const platformRule = ({ trigger }: Filter) => {
  const param = trigger?.params.find(({ name }) => name === "platform");
  const isIncluded = param?.strings.includes("WEB") ?? false;
  return isIncluded === (!param || param.operator === "is");
};

interface FiltersOptions {
  confirm: (
    recordingID: string,
    sessionID: number,
    conditionID: string
  ) => void;
  queue: Queue;
  session: Session;
  sink: Sink;
  stored: Item;
}
/** Match events against the triggers that the server configured for the project. */
export const createFilters = ({
  confirm,
  queue,
  session,
  sink,
  stored,
}: FiltersOptions) => {
  const { info } = session;
  const state = itemsOf(stored);
  let source = { conditions: state.rc, filters: state.f };
  let filters = readFilters(source.filters);
  let conditions = readConditions(source.conditions);
  let isConfigured = Array.isArray(source.filters);
  let counts = readCounts(state.mc);
  let active = readCounts(state.t);
  let requests = new Map<string, { body?: Item; keys: Set<string> }>();
  let waitingEnds = new Map<string, number[]>();
  let durations = new Map<string, number>();
  let activeDurations = new Map<string, number>();

  const countOf = (uuid: string) => counts.get(uuid) ?? 0;
  const addMatches = (uuids: string[], time: number, details: Items) => {
    const accepted = uuids.filter((uuid) => countOf(uuid) < mostMatches);
    for (const uuid of accepted) {
      counts.set(uuid, countOf(uuid) + 1);
    }
    if (accepted.length > 0) {
      sink.add("filter.Match", () => ({ ...details, uuids: accepted }), {
        time,
      });
    }
  };
  const start = (uuid: string, time: number) => active.set(uuid, time);
  const end = (uuid: string, time: number) => {
    const started = active.get(uuid);
    active.delete(uuid);
    if (started) {
      addMatches([uuid], time, { duration: time - started });
    }
  };
  /** Take the earliest end that came in before its start was seen. */
  const takeEnd = (uuid: string, time: number) => {
    const ends = waitingEnds.get(uuid) ?? [];
    const next = Math.min(...ends.filter((candidate) => candidate > time));
    if (Number.isFinite(next)) {
      ends.splice(ends.indexOf(next), 1);
      return next;
    }
  };

  /** A request matches together with its response. */
  const settle = (
    { data, type }: RecordedEvent,
    key: string,
    keepsBody = false
  ) => {
    const request = requests.get(String(data.reqId));
    if (type === "network.RequestEvent") {
      request?.keys.add(key);
      if (request && keepsBody && data.body) {
        request.body = data.body;
      }
      return false;
    }
    return (
      type !== "network.ResponseEvent" || (request?.keys.has(key) ?? false)
    );
  };
  const reportErrorState = (
    { data, time, type }: RecordedEvent,
    { errorHash, isErrorState, type: filterType, uuid }: Filter
  ) => {
    if (
      type !== "filter.VisibleElement" ||
      !isErrorState ||
      !errorHash ||
      countOf(uuid) >= mostMatches
    ) {
      return;
    }
    counts.set(uuid, countOf(uuid) + 1);
    const { browserHref, textContent } = data;
    sink.add(
      "filter.ErrorState",
      () => ({
        browserHref,
        filterHash: errorHash,
        filterType,
        referralHref: "",
        textContent,
      }),
      { time }
    );
  };
  const isEdge = (
    event: RecordedEvent,
    filter: Filter,
    edge: "end" | "start"
  ) => {
    const key = edgeKey(filter.uuid, edge);
    const predicate = filter.transaction?.[edge];
    if (!predicate) {
      return false;
    }
    const isMatch =
      event.type === "filter.VisibleElement"
        ? predicate.trigger !== undefined &&
          arrayOf(event.data.uuids).includes(key)
        : evaluate(event, predicate) === "match";
    return isMatch && settle(event, key);
  };
  const runTransaction = (event: RecordedEvent, filter: Filter) => {
    const { uuid } = filter;
    const { time } = event;
    const started = active.get(uuid);
    if (started !== undefined) {
      if (isEdge(event, filter, "end") && time >= started) {
        reportErrorState(event, filter);
        end(uuid, time);
      }
    } else if (
      event.type !== "filter.VisibleElement" &&
      isEdge(event, filter, "end")
    ) {
      const ends = waitingEnds.get(uuid) ?? [];
      waitingEnds.set(uuid, [...ends, time].slice(-mostWaitingEnds));
    }
    if (isEdge(event, filter, "start")) {
      reportErrorState(event, filter);
      start(uuid, time);
      const waiting = takeEnd(uuid, time);
      if (waiting !== undefined) {
        end(uuid, waiting);
      }
    }
  };
  /** Transactions report their own match, so they give no result here. */
  const test = (event: RecordedEvent, filter: Filter) => {
    if (event.type === "filter.VisibleElement" && filter.trigger) {
      const isMatch = arrayOf(event.data.uuids).includes(filter.uuid);
      if (isMatch) {
        reportErrorState(event, filter);
      }
      return isMatch ? "match" : undefined;
    }
    if (!filter.trigger && filter.transaction) {
      runTransaction(event, filter);
      return;
    }
    const outcome = evaluate(event, filter);
    const keepsBody = (filter.trigger?.requestPaths.length ?? 0) > 0;
    return outcome === "match" && !settle(event, filter.uuid, keepsBody)
      ? undefined
      : outcome;
  };

  const readDurations = () => {
    const threshold = info.recordingConditionThreshold;
    if (!threshold) {
      return;
    }
    const rules = conditions
      .filter(({ samplingRate }) => samplingRate > threshold)
      .flatMap((condition) => condition.rules);
    for (const { trigger, type, uuid } of rules) {
      const limit = readDuration(trigger?.params[0]?.strings[0]);
      if (limit && type === "sessionDuration") {
        durations.set(uuid, limit);
      } else if (limit && type === "duration") {
        activeDurations.set(uuid, limit);
      }
    }
  };
  const checkConfirmation = (event: RecordedEvent) => {
    const { recordingID, sessionID } = info;
    const threshold = info.recordingConditionThreshold;
    if (
      conditions.length === 0 ||
      event.sessionID !== sessionID ||
      session.current() ||
      threshold === undefined
    ) {
      return;
    }
    for (const { rules, samplingRate, uuid } of conditions) {
      if (samplingRate <= threshold) {
        continue;
      }
      let isComplete = true;
      for (const rule of rules) {
        if (active.has(rule.uuid)) {
          continue;
        }
        if (rule.type === "platform") {
          if (!platformRule(rule)) {
            isComplete = false;
            break;
          }
          start(rule.uuid, event.time);
        } else if (test(event, rule)) {
          start(rule.uuid, event.time);
          counts.set(rule.uuid, countOf(rule.uuid) + 1);
        } else {
          isComplete = false;
        }
      }
      if (isComplete) {
        confirm(recordingID, sessionID, uuid);
      }
    }
  };
  const checkDurations = (event: RecordedEvent) => {
    const { time, type } = event;
    const candidates = [
      ...durations,
      ...(activity.has(type) ? activeDurations : []),
    ];
    const reached = candidates.filter(
      ([, limit]) => time >= info.originalStartTime + limit
    );
    for (const [uuid] of reached) {
      start(uuid, time);
      durations.delete(uuid);
      activeDurations.delete(uuid);
    }
    if (reached.length > 0) {
      checkConfirmation(event);
    }
  };
  const describeState = () => ({
    f: source.filters,
    mc: Object.fromEntries(counts),
    rc: source.conditions,
    t: Object.fromEntries(active),
  });
  const runFilters = (event: RecordedEvent) => {
    const { data, time, type } = event;
    const uuids: string[] = [];
    const sent: Items = {};
    const received: Items = {};
    for (const filter of filters) {
      if (filter.onlyMatchOnce && countOf(filter.uuid) > 0) {
        continue;
      }
      if (test(event, filter) !== "match") {
        continue;
      }
      uuids.push(filter.uuid);
      const { trigger } = filter;
      if (trigger && type === "network.ResponseEvent") {
        const { body } = requests.get(String(data.reqId)) ?? {};
        Object.assign(sent, pick(body, trigger.requestPaths));
        Object.assign(received, pick(data.body, trigger.responsePaths));
      }
    }
    const isResponse = type === "network.ResponseEvent";
    addMatches(uuids, time, {
      duration: isResponse ? (numericOf(data.duration) ?? 0) : 0,
      ...(isResponse && {
        networkMatchData: {
          href: data.url,
          ...(Object.keys(sent).length > 0 && {
            requestBody: JSON.stringify(sent),
          }),
          ...(Object.keys(received).length > 0 && {
            responseBody: JSON.stringify(received),
          }),
        },
      }),
    });
    checkConfirmation(event);
  };
  /** The queue accounts for the settings of the triggers like for an event. */
  const configure = () =>
    queue.configure("CONFIGURE_FILTER_MANAGER", {
      filterManagerState: describeState(),
      originalStartTime: info.originalStartTime,
      recordingConditionThreshold: info.recordingConditionThreshold || null,
      recordingStatus: {
        recordingID: info.recordingID,
        sessionID: info.sessionID,
        status: Boolean(session.current()),
      },
    });
  readDurations();
  if (stored) {
    configure();
  }

  return {
    get conditions() {
      return conditions;
    },
    configure,
    countOf,
    get filters() {
      return filters;
    },
    isActive: (uuid: string) => active.has(uuid),
    /** The settings have arrived, from the server or from an earlier page. */
    get isConfigured() {
      return isConfigured;
    },
    observe(event: RecordedEvent) {
      if (filters.length === 0 && conditions.length === 0) {
        return;
      }
      checkDurations(event);
      const { data, time, type } = event;
      const id = String(data.reqId);
      if (type === "filter.ForceMatch") {
        addMatches([String(data.id)], time, { duration: 0 });
      } else if (type === "filter.StartTransaction") {
        start(String(data.id), time);
      } else if (type === "filter.EndTransaction") {
        end(String(data.id), time);
      } else if (
        filtered.has(type) ||
        (type === "browser.MouseEvent" && data.eventType === "CLICK")
      ) {
        if (type === "network.RequestEvent") {
          requests.set(id, { keys: new Set() });
        }
        runFilters(event);
        if (type === "network.ResponseEvent") {
          requests.delete(id);
        }
      }
    },
    /** Forget the triggers. A new session asks the server again. */
    reset() {
      source = { conditions: undefined, filters: undefined };
      filters = [];
      conditions = [];
      isConfigured = false;
      counts = new Map();
      active = new Map();
      requests = new Map();
      waitingEnds = new Map();
      durations = new Map();
      activeDurations = new Map();
    },
    /** Use the triggers from the server. The first ones of a session stay in use. */
    setTriggers(newFilters: Item[], newConditions: Item[]) {
      if (!isConfigured) {
        source = { conditions: newConditions, filters: newFilters };
        filters = readFilters(newFilters);
        conditions = readConditions(newConditions);
        isConfigured = true;
        configure();
      }
      readDurations();
      return conditions.length > 0;
    },
    store: () => (isConfigured ? describeState() : undefined),
  };
};
export type Filters = ReturnType<typeof createFilters>;
