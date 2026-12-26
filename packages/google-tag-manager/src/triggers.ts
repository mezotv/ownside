import { listenForClicks, listenForLinks } from "./clicks.js";
import { matchesAll } from "./conditions.js";
import { constantOf } from "./container.js";
import type {
  ContainerVersion,
  ExportedTrigger,
  Parameter,
} from "./container.js";
import type { Listener, ListenerContext, StartListener } from "./listener.js";
import {
  listenForErrors,
  listenForHistory,
  listenForTimer,
} from "./page-events.js";
import { resolveSettings } from "./parameters.js";
import type { ReadVariable } from "./parameters.js";
import { listenForScrolling } from "./scrolling.js";
import { listenForForms } from "./submissions.js";
import { givenText } from "./values.js";
import { listenForVideos } from "./videos.js";
import { listenForVisibility } from "./visibility.js";

interface Kind {
  event: string;
  /** Everything on the page causes these events, and not one trigger. */
  isShared?: boolean;
  listener?: Listener;
  /** The type of the listener, which a page can block. */
  type?: string;
}
const kinds = new Map<string, Kind>([
  [
    "CLICK",
    {
      event: "gtm.click",
      isShared: true,
      listener: listenForClicks,
      type: "cl",
    },
  ],
  ["CONSENT_INIT", { event: "gtm.init_consent" }],
  ["DOM_READY", { event: "gtm.dom" }],
  [
    "ELEMENT_VISIBILITY",
    {
      event: "gtm.elementVisibility",
      listener: listenForVisibility,
      type: "evl",
    },
  ],
  [
    "FORM_SUBMISSION",
    { event: "gtm.formSubmit", listener: listenForForms, type: "fsl" },
  ],
  [
    "HISTORY_CHANGE",
    {
      event: "gtm.historyChange",
      isShared: true,
      listener: listenForHistory,
      type: "hl",
    },
  ],
  ["INIT", { event: "gtm.init" }],
  [
    "JS_ERROR",
    {
      event: "gtm.pageError",
      isShared: true,
      listener: listenForErrors,
      type: "jel",
    },
  ],
  [
    "LINK_CLICK",
    { event: "gtm.linkClick", listener: listenForLinks, type: "lcl" },
  ],
  ["PAGEVIEW", { event: "gtm.js" }],
  [
    "SCROLL_DEPTH",
    { event: "gtm.scrollDepth", listener: listenForScrolling, type: "sdl" },
  ],
  ["TIMER", { event: "gtm.timer", listener: listenForTimer, type: "tl" }],
  ["TRIGGER_GROUP", { event: "gtm.triggerGroup" }],
  ["WINDOW_LOADED", { event: "gtm.load" }],
  [
    "YOU_TUBE_VIDEO",
    { event: "gtm.video", listener: listenForVideos, type: "ytl" },
  ],
]);
/** Triggers that every container has. */
const fixed = new Map([
  ["2147479553", "gtm.js"],
  ["2147479572", "gtm.init_consent"],
  ["2147479573", "gtm.init"],
]);
const startEvents = new Map([
  ["DOM_READY", "gtm.dom"],
  ["WINDOW_LOAD", "gtm.load"],
]);

interface CompiledTrigger {
  event?: string;
  id: string;
  kind?: Kind;
  /** How often each trigger of a group has to fire, by its ID. */
  members: ReadonlyMap<string, number>;
  source: ExportedTrigger;
  unique: string;
}

const listenerParameters = (trigger: ExportedTrigger): Parameter[] => {
  const { checkValidation, eventName, interval, limit } = trigger;
  const { waitForTags, waitForTagsTimeout } = trigger;
  const own = {
    checkValidation,
    eventName,
    interval,
    limit,
    waitForTags,
    waitForTagsTimeout,
  };
  return [
    ...(trigger.parameter ?? []),
    ...Object.entries(own).flatMap(([key, value]) =>
      value ? [{ ...value, key }] : []
    ),
  ];
};
/** A group can name a trigger several times. It then has to fire as often. */
const membersOf = ({ parameter }: ExportedTrigger) => {
  const members = new Map<string, number>();
  const list = parameter?.find(({ key }) => key === "triggerIds")?.list;
  for (const { value = "" } of list ?? []) {
    members.set(value, (members.get(value) ?? 0) + 1);
  }
  return members;
};

export interface TriggerContext extends ListenerContext {
  /** The numeric ID of the container, which sets its triggers apart. */
  containerId: string;
  isAllowed: (type: string) => boolean;
  /** Take the next number, which also numbers the messages of the page. */
  nextId: () => number;
  read: ReadVariable;
  /** The triggers that a message names. */
  triggersOf: () => string;
}

/** Decide which triggers fire on an event and listen to the page for them. */
export const createTriggers = (
  version: ContainerVersion,
  context: TriggerContext
) => {
  const { containerId, isAllowed, nextId } = context;
  const { push, read, signal, triggersOf } = context;
  const triggers = (version.trigger ?? []).map((source): CompiledTrigger => {
    const type = constantOf(source.type);
    const kind = kinds.get(type);
    const id = source.triggerId ?? "";
    const named = type === "TIMER" ? source.eventName?.value : undefined;
    const event = named || kind?.event;
    return {
      id,
      members: type === "TRIGGER_GROUP" ? membersOf(source) : new Map(),
      source,
      unique: `${containerId}_${id}`,
      ...(event && { event }),
      ...(kind && { kind }),
    };
  });
  const started = new Map<Listener, StartListener>();
  const listening = new Set<CompiledTrigger>();
  const firings = new Map<string, number>();
  const finished = new Set<CompiledTrigger>();
  let isStarted = false;
  let completed: string[] = [];

  const fires = (
    { event, kind, members, source, unique }: CompiledTrigger,
    name: string
  ) => {
    if (event !== undefined && event !== name) {
      return false;
    }
    if ((kind?.listener && !kind.isShared) || members.size > 0) {
      const named = triggersOf();
      if (named && !named.split(",").includes(unique)) {
        return false;
      }
    }
    return (
      matchesAll(source.customEventFilter, read) &&
      matchesAll(source.filter, read)
    );
  };
  const report = () => {
    const ids = completed.join(",");
    completed = [];
    if (!signal.aborted) {
      push({ event: "gtm.triggerGroup", "gtm.triggers": ids });
    }
  };
  const checkGroups = () => {
    if (!isStarted) {
      return;
    }
    for (const group of triggers) {
      const { members, unique } = group;
      if (
        members.size > 0 &&
        !finished.has(group) &&
        [...members].every(([id, times]) => (firings.get(id) ?? 0) >= times)
      ) {
        finished.add(group);
        // Groups that complete together share one message.
        if (completed.length === 0) {
          setTimeout(report, 0);
        }
        completed.push(unique);
      }
    }
  };
  const listen = (trigger: CompiledTrigger) => {
    const { kind, source, unique } = trigger;
    const { listener, type = "" } = kind ?? {};
    if (!listener || !isAllowed(type)) {
      return;
    }
    listening.add(trigger);
    const start = started.get(listener) ?? listener({ ...context, push });
    started.set(listener, start);
    // Clicks have no trigger ID of their own and take a number instead.
    const id = type === "cl" ? String(nextId()) : unique;
    start(id, resolveSettings(listenerParameters(source), read));
  };
  return {
    /** The triggers that fire on an event, by their ID in the export. */
    fired(name: string): ReadonlySet<string> {
      const ids = new Set(
        triggers.filter((trigger) => fires(trigger, name)).map(({ id }) => id)
      );
      for (const [id, event] of fixed) {
        if (event === name) {
          ids.add(id);
        }
      }
      for (const id of ids) {
        firings.set(id, (firings.get(id) ?? 0) + 1);
      }
      return ids;
    },
    /** Listen for the triggers that begin with this event. */
    start(name: string) {
      for (const trigger of triggers) {
        const { source } = trigger;
        const option = source.parameter?.find(
          ({ key }) => key === "triggerStartOption"
        )?.value;
        const begin = startEvents.get(givenText(option)) ?? "gtm.js";
        if (
          begin === name &&
          !listening.has(trigger) &&
          matchesAll(source.autoEventFilter, read)
        ) {
          listen(trigger);
        }
      }
      if (name === "gtm.js") {
        isStarted = true;
      }
      checkGroups();
    },
  };
};
export type Triggers = ReturnType<typeof createTriggers>;
