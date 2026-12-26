import { isCallable } from "@ownside/core/callable";
import { consentGate } from "@ownside/core/client";
import type { ConsentRecorder } from "@ownside/core/consent-record";

import { consentStates } from "./consent.js";
import type { ContainerVersion } from "./container.js";
import type { ContainerCommands } from "./google-tags.js";
import { shareGoogle } from "./google.js";
import type { GoogleClient } from "./google.js";
import { createModel } from "./model.js";
import { readRestrictions } from "./restrictions.js";
import { createTags } from "./tags.js";
import type { TagHook, TagReport } from "./tags.js";
import { createTriggers } from "./triggers.js";
import {
  callSafely,
  givenText,
  isList,
  isNumber,
  isRecord,
  isString,
  memberOf,
  recordOf,
} from "./values.js";
import type { LayerRecord, LayerValue } from "./values.js";
import { createVariables } from "./variables.js";
import type { VariableHook } from "./variables.js";

export type Entry = Iterable<LayerValue> | LayerValue;
export interface EngineOptions {
  /** Whether the container may run at all. Defaults to true. */
  consent?: boolean;
  /** Runs Google's tags, such as `createGtag()` from `@ownside/gtag`. */
  google?: GoogleClient;
  /** Where the visitor is, such as "GB-ENG", for regional Consent Mode defaults. */
  region?: string;
  /** Work of tags that exist only as code, by the name of the tag. */
  tags?: Record<string, TagHook | undefined>;
  /** Values of variables that exist only as code, by the name of the variable. */
  variables?: Record<string, VariableHook | undefined>;
}
/** Numbers the events and commands of a page, for all of its containers. */
export interface Numbering {
  /** The numbers of commands, which cannot hold them like other messages. */
  readonly commands: WeakMap<Iterable<LayerValue>, number>;
  last: number;
}
export const createNumbering = (): Numbering => ({
  commands: new WeakMap(),
  last: 0,
});
interface EngineContext {
  numbering: Numbering;
  options: EngineOptions;
  publicId: string;
  /** Add messages to the queue. It answers true when no tag ran. */
  push: (...entries: LayerRecord[]) => boolean;
  /** The data layer, which several containers may read. */
  queue: object;
  /** Shows the state of Consent Mode to the page. */
  recorder?: ConsentRecorder;
  /** How many containers read the queue. */
  subscribers: () => number;
  version: ContainerVersion;
}

const idField = "gtm.uniqueEventId";
const isCommand = (entry: Entry): entry is Iterable<LayerValue> =>
  Object.prototype.toString.call(entry) === "[object Arguments]";

/** A message made of a `gtag()` command. */
const messageOf = (command: readonly LayerValue[]): LayerRecord | undefined => {
  const [name, first, second] = command;
  if (name === "event" && isString(first)) {
    const { event_callback: callback, event_timeout: timeout } =
      recordOf(second);
    return {
      event: first,
      eventModel: recordOf(second),
      ...(callback !== undefined && { eventCallback: callback }),
      ...(timeout !== undefined && { eventTimeout: timeout }),
    };
  }
  if (name === "js") {
    return {
      event: "gtm.js",
      "gtm.start": first instanceof Date ? first.getTime() : Date.now(),
    };
  }
  if (name === "set") {
    const fields = isRecord(first)
      ? first
      : Object.fromEntries([[givenText(first), second]]);
    // A page cannot fire triggers with this command.
    return { ...fields, _clear: true, event: undefined };
  }
  return undefined;
};

/** Commands that take a number, whether or not they make an event. */
const numbered = new Set<LayerValue>([
  "config",
  "consent",
  "event",
  "js",
  "set",
]);
/** Commands that start a container, as any event does. */
const starting = new Set<LayerValue>(["config", "event", "get", "js"]);
/** Runs one container on the messages of a data layer. */
export const createEngine = ({
  numbering,
  options,
  publicId,
  push,
  queue,
  recorder,
  subscribers,
  version,
}: EngineContext) => {
  const { google } = options;
  const share = google && shareGoogle(google);
  const model = createModel();
  const disposed = new AbortController();
  const consent = consentStates({
    signal: disposed.signal,
    ...(options.region && { region: options.region }),
    ...(recorder && { recorder }),
  });
  const nextId = () => {
    numbering.last += 1;
    return numbering.last;
  };
  let isAllowed = readRestrictions(model);
  /** The page can change its limits. Each event goes by those at its start. */
  const allows = (type: string) => isAllowed(type);
  const containerId =
    version.container?.containerId ?? version.containerId ?? publicId;
  let commands: ContainerCommands | undefined;
  const commandsOf = () => {
    commands ??= google?.tagManager(containerId);
    return commands;
  };
  const readFor = createVariables({
    commands: commandsOf,
    hooks: options.variables ?? {},
    isAllowed: allows,
    model,
    publicId,
    version,
  });
  let read = readFor(model.moment());

  /** The number that an entry has from the page or from another container. */
  const numberOf = (entry: Entry) => {
    const given = isCommand(entry)
      ? numbering.commands.get(entry)
      : recordOf(entry)[idField];
    return isNumber(given) ? given : undefined;
  };
  const starts = (entry: Entry) =>
    isCommand(entry)
      ? starting.has([...entry][0])
      : Boolean(recordOf(entry).event);

  const createSession = (signal: AbortSignal) => {
    const triggers = createTriggers(version, {
      containerId,
      isAllowed: allows,
      nextId,
      push: (message) => push(message),
      queue,
      read: (name) => read(name),
      signal,
      startedAt: () => Number(model.get("gtm.start")) || 0,
      subscribers,
      triggersOf: () => givenText(model.get("gtm.triggers")),
    });
    const tags = createTags(version, {
      commands: commandsOf(),
      consent,
      hooks: options.tags ?? {},
      isAllowed: allows,
      model,
      signal,
    });
    let isBegun = false;
    let isPageSeen = false;
    const fire = (
      name: string,
      id: number,
      settle: (reports: TagReport[]) => void,
      timeout?: number
    ) => {
      model.set("event", name);
      model.set(idField, id);
      if (name === "gtm.js" && isPageSeen) {
        settle([]);
        return false;
      }
      isPageSeen ||= name === "gtm.js";
      isAllowed = readRestrictions(model);
      const moment = model.moment();
      read = readFor(moment);
      const fired = triggers.fired(name);
      const hasRun = tags.run(fired, {
        id,
        moment,
        name,
        read,
        settle,
        ...(timeout !== undefined && { timeout }),
      });
      if (!signal.aborted) {
        triggers.start(name);
      }
      return hasRun;
    };
    return {
      /** Fire the events that come before the first one of the page, once. */
      begin(entry: Entry) {
        if (isBegun || !starts(entry)) {
          return;
        }
        isBegun = true;
        const given = numberOf(entry);
        const ids =
          given === undefined ? [nextId(), nextId()] : [given - 2, given - 1];
        for (const [index, id] of ids.entries()) {
          model.set("eventModel", undefined);
          fire(index === 0 ? "gtm.init_consent" : "gtm.init", id, () => {
            // Nobody waits for the tags of these events.
          });
        }
      },
      fire,
    };
  };

  let session: ReturnType<typeof createSession> | undefined;
  const remember = (message: LayerRecord) => {
    const isFresh = message._clear === true;
    for (const [key, value] of Object.entries(message)) {
      if (key !== "_clear") {
        if (isFresh) {
          model.set(key, undefined);
        }
        model.set(key, value);
      }
    }
  };
  const receive = (message: LayerRecord, entry?: LayerRecord) => {
    model.set("eventModel", undefined);
    remember(message);
    const { event, eventCallback, eventTimeout } = message;
    if (!isString(event) || event === "") {
      return false;
    }
    const given = numberOf(message);
    const id = given ?? nextId();
    if (entry && given === undefined && Object.isExtensible(entry)) {
      entry[idField] = id;
    }
    const settle = (tags: TagReport[]) => {
      callSafely(eventCallback, publicId, {
        tags: tags.map((report) => ({ ...report })),
      });
    };
    if (!session) {
      setTimeout(() => settle([]), 0);
      return false;
    }
    return session.fire(
      event,
      id,
      settle,
      eventTimeout === undefined ? undefined : Number(eventTimeout)
    );
  };
  const command = (entry: Iterable<LayerValue>) => {
    const values = [...entry];
    const [name, kind, settings] = values;
    if (name === "consent") {
      if (kind === "default") {
        consent.setDefaults(settings);
      } else if (kind === "update") {
        consent.update(settings);
      }
    }
    const message = messageOf(values);
    if (numbered.has(name) && !numbering.commands.has(entry)) {
      numbering.commands.set(entry, nextId());
    }
    const id = numbering.commands.get(entry);
    share?.send(entry, values);
    return message
      ? receive(message.event ? { ...message, [idField]: id } : message)
      : false;
  };

  const layer = {
    get: (key: string) => model.get(key),
    name: "",
    reset: () => model.reset(),
    set: (key: string, value: LayerValue) => model.extend(key, value),
  };
  /** Entries such as ["cart.push", item] call a method of a value. */
  const callMethod = ([path, ...given]: readonly LayerValue[]) => {
    if (!isString(path)) {
      return;
    }
    const parts = path.split(".");
    const method = parts.pop() ?? "";
    const owner = model.get(parts.join("."));
    if (owner !== null && owner !== undefined) {
      const found = memberOf(owner, method);
      if (isCallable(found)) {
        // SAFETY: The page chose the method and what it receives.
        const run = found as (...values: LayerValue[]) => void;
        run.call(owner, ...given);
      }
    }
  };
  /** Take in one entry of the queue. The answer tells whether a tag ran. */
  const take = (entry: Entry): boolean => {
    try {
      session?.begin(entry);
      if (isCommand(entry)) {
        return command(entry);
      }
      if (isCallable(entry)) {
        // SAFETY: Functions in the queue work on the data layer as `this`.
        const change = entry as (this: typeof layer) => void;
        change.call(layer);
      } else if (isList(entry)) {
        callMethod(entry);
      } else if (isRecord(entry)) {
        return receive(entry, entry);
      }
    } catch {
      // The mistakes of the page must not stop the container.
    }
    return false;
  };

  const waiting: Entry[] = [];
  let hasConsent = false;
  let isBusy = false;
  let isOpen = false;
  const drain = () => {
    let hasRun = false;
    if (!isOpen || !hasConsent || isBusy) {
      return hasRun;
    }
    isBusy = true;
    // Entries that come in while others run wait for their turn.
    while (waiting.length > 0 && !disposed.signal.aborted) {
      hasRun = take(waiting.shift()) || hasRun;
    }
    isBusy = false;
    return hasRun;
  };
  const enqueue = (entries: readonly Entry[]) => {
    // The page may still call this container through the method of another one.
    if (!disposed.signal.aborted) {
      waiting.push(...entries);
    }
  };
  const gate = consentGate((signal) => {
    const isAgain = hasConsent;
    hasConsent = true;
    share?.start();
    session = createSession(signal);
    signal.addEventListener(
      "abort",
      () => {
        session = undefined;
        share?.stop();
      },
      { once: true }
    );
    drain();
    if (isAgain) {
      // The page has started long ago, but this container begins again. Others
      // on the same queue have seen these events and must not see them twice.
      enqueue([
        { event: "gtm.js", "gtm.start": Date.now() },
        ...(document.readyState === "loading" ? [] : [{ event: "gtm.dom" }]),
        ...(document.readyState === "complete" ? [{ event: "gtm.load" }] : []),
      ]);
      drain();
    }
  });

  return {
    consent: (granted: boolean) => gate.consent(granted),
    dispose() {
      disposed.abort();
      waiting.length = 0;
      gate.dispose();
    },
    /** Work through the entries that wait. The answer tells whether a tag ran. */
    drain,
    /** Take in entries of the queue without looking at them yet. */
    enqueue,
    layer,
    /** Work through what has come in so far, and from now on at once. */
    open() {
      isOpen = !disposed.signal.aborted;
      drain();
    },
  };
};
export type Engine = ReturnType<typeof createEngine>;
