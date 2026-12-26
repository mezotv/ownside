import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  listOf,
  numberOf,
  parseValue,
  textOf,
} from "@ownside/core/values";

import type { Context } from "./context.js";
import { inOrder } from "./field-order.js";
import { isSeenState } from "./guide-model.js";
import type { GuideList, LastStep } from "./guide-types.js";
import { leadingInteger } from "./lengths.js";
import { hour, second } from "./numbers.js";

const storageName = "lastStepAdvanced";
const lifetime = 10 * second;
const requestLifetime = hour;
export const throttleNames = [
  "latestDismissedAutoAt",
  "latestSnoozedAutoAt",
  "finalAdvancedAutoAt",
] as const;
export type ThrottleName = (typeof throttleNames)[number];

export interface StoredStep extends LastStep {
  dismissCount?: number | undefined;
  guideId: string;
  guideStepId: string;
  seenReason?: string | undefined;
  snoozeEndTime?: number | undefined;
  state: string;
  tabId?: string | undefined;
  time: number;
}
const storedStep = (value: Value): StoredStep[] => {
  const item = fieldsOf(value);
  const guideId = textOf(item.guideId);
  const guideStepId = textOf(item.guideStepId);
  const time = numberOf(item.time);
  const state = textOf(item.state);
  return guideId && guideStepId && time !== undefined && state
    ? [{ ...item, guideId, guideStepId, state, time }]
    : [];
};
const storedOrder =
  "tabId guideId guideStepId time state visitorId seenReason destinationStepId dismissCount snoozeEndTime";
const isOver = (state: string | undefined) =>
  state === "advanced" || state === "dismissed";

interface GuideStateOptions {
  context: Context;
  guides: GuideList;
  /** Another tab moved on. Show nothing here until this tab is in use again. */
  onOtherTab: () => void;
  onReturn: (isStale: boolean) => void;
  /** Keep what happened to a step, also where the guides themselves are kept. */
  onStep: (step: StoredStep) => void;
  /** Keep what another frame says. */
  onStored: (step: StoredStep) => void;
}
/**
 * Remember for a moment what the visitor did, because the server may not know it yet
 * when the next page asks for guides.
 */
export const createGuideState = ({
  context: { apiKey, config, hub, identity, signal, store, tracer },
  guides,
  onOtherTab,
  onReturn,
  onStep,
  onStored,
}: GuideStateOptions) => {
  const steps = new Map<string, StoredStep>();
  const throttles = new Map<ThrottleName, number>();
  let last: LastStep | undefined;
  let requestedAt = -Infinity;
  let lostFocus = false;
  const place = () => ({
    suffix: config.text("crossAppGuideStorageSuffix"),
  });
  const isOwn = ({ visitorId }: LastStep) =>
    !visitorId || visitorId === identity.visitor();
  const expire = () => {
    for (const [id, { time }] of steps) {
      if (Date.now() - time > lifetime) {
        steps.delete(id);
      }
    }
  };
  const laterOf = (name: ThrottleName, value: Value) => {
    const time = leadingInteger(String(value));
    const known = throttles.get(name);
    if (!Number.isNaN(time) && (known === undefined || known < time)) {
      throttles.set(name, time);
    }
  };
  const loadThrottles = () => {
    for (const name of throttleNames) {
      laterOf(name, store.read(name));
    }
  };
  const readSteps = () => {
    const found = parseValue(store.read(storageName, place()));
    return (Array.isArray(found) ? found : [found]).flatMap((item) =>
      storedStep(item)
    );
  };
  const apply = () => {
    expire();
    let latest: StoredStep | undefined;
    for (const item of steps.values()) {
      const guide = isOwn(item) ? guides.find(item.guideId) : undefined;
      if (guide && !guide.channel && (!latest || item.time > latest.time)) {
        latest = item;
      }
      const step = guide?.steps.find(({ id }) => id === item.guideStepId);
      if (guide && step) {
        const { progress } = step;
        if (isSeenState(item.state)) {
          progress.seenState = item.state;
        }
        progress.snoozeEndTime = item.snoozeEndTime;
        progress.seenReason = item.seenReason ?? progress.seenReason;
        progress.lastSeenAt = item.time;
        progress.destinationStepId =
          item.destinationStepId ?? progress.destinationStepId;
        if (item.dismissCount !== undefined) {
          progress.dismissCount = Math.max(
            item.dismissCount,
            progress.dismissCount ?? 0
          );
        }
        for (const earlier of guide.steps.slice(0, step.index)) {
          if (!isOver(earlier.progress.seenState)) {
            earlier.progress.seenState = "advanced";
          }
        }
      }
    }
    if (latest) {
      last = { ...last, ...latest };
    }
  };
  const load = () => {
    for (const item of readSteps()) {
      steps.set(item.guideStepId, item);
    }
    loadThrottles();
  };
  const write = () => {
    expire();
    store.write(
      storageName,
      JSON.stringify(
        [...steps.values()].map((step) => ({ tabId: tracer.tabId(), ...step }))
      ),
      { ...place(), lifetime }
    );
  };
  const key = () => `_pendo_${storageName}.${place().suffix ?? apiKey}`;
  addEventListener(
    "storage",
    (event) => {
      if (event.key === key()) {
        const [newest] = readSteps().toSorted(
          (first, second_) => second_.time - first.time
        );
        if (
          newest?.tabId &&
          newest.tabId !== tracer.tabId() &&
          newest.time > (last?.time ?? 0)
        ) {
          onOtherTab();
          load();
          apply();
          lostFocus = true;
        }
      } else if (
        throttleNames.some((name) => event.key === `_pendo_${name}.${apiKey}`)
      ) {
        loadThrottles();
      }
    },
    { signal }
  );
  const regain = () => {
    const isStale = Date.now() - requestedAt > requestLifetime;
    if (lostFocus || (isStale && Number.isFinite(requestedAt))) {
      const wasLost = lostFocus;
      lostFocus = false;
      if (wasLost || isStale) {
        onReturn(isStale);
      }
    }
  };
  addEventListener("focus", regain, { signal });
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "visible") {
        regain();
      }
    },
    { signal }
  );
  hub.on("identify", ({ wasCleared }) => {
    if (wasCleared) {
      steps.clear();
      store.clear(storageName, place());
    }
  });
  return {
    clear() {
      for (const name of throttleNames) {
        store.clear(name);
      }
    },
    hasLostFocus: () => lostFocus,
    last: () => last,
    markThrottle(name: ThrottleName, time: number) {
      throttles.set(name, time);
      store.write(name, time, { lifetime });
    },
    /** The server says where the visitor stopped, and what this browser knows wins. */
    receive(answer: Fields) {
      const received: LastStep = answer;
      last = { ...received, visitorId: identity.visitor() };
      requestedAt = Date.now();
      for (const name of throttleNames) {
        laterOf(name, answer[name]);
      }
      for (const item of storedStep(last)) {
        steps.set(item.guideStepId, item);
      }
      load();
      apply();
    },
    /** What the visitor did with a step in another frame. */
    receiveOther(seen: LastStep) {
      const [item] = storedStep(seen);
      if (!item) {
        return;
      }
      const guide = guides.find(item.guideId);
      if (isOwn(item)) {
        steps.set(item.guideStepId, item);
        if (guide && !guide.channel) {
          last = item;
        }
        onStored(item);
      }
      write();
      const step = guide?.steps.find(({ id }) => id === item.guideStepId);
      if (step) {
        const { progress } = step;
        progress.seenState = isSeenState(item.state)
          ? item.state
          : progress.seenState;
        progress.seenReason = item.seenReason ?? progress.seenReason;
        progress.lastSeenAt = item.time;
        progress.dismissCount = item.dismissCount || progress.dismissCount;
        progress.snoozeEndTime = item.snoozeEndTime || progress.snoozeEndTime;
      }
    },
    /** Times that the server knows about guides that showed by themselves. */
    receiveThrottles(answer: Fields) {
      for (const name of throttleNames) {
        laterOf(name, answer[name]);
      }
    },
    record(item: Omit<StoredStep, "visitorId">) {
      // SAFETY: Spreading the optional fields keeps the required ones.
      const stored = inOrder(storedOrder, {
        ...item,
        visitorId: identity.visitor(),
      }) as StoredStep;
      steps.set(stored.guideStepId, stored);
      const guide = guides.find(stored.guideId);
      if (guide && !guide.channel) {
        last = stored;
      }
      write();
      onStep(stored);
    },
    reload() {
      load();
      apply();
    },
    steps: () => listOf([...steps.values()]),
    throttle: () => Math.max(-Infinity, ...throttles.values()),
  };
};
export type GuideState = ReturnType<typeof createGuideState>;
