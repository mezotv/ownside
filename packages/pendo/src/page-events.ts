import { isCallable } from "@ownside/core/callable";
import type { Value } from "@ownside/core/values";
import { isText } from "@ownside/core/values";

import type { Hub, Report } from "./context.js";
import { errorOf } from "./context.js";
import type { CapturedEvent } from "./event-notes.js";
import type { GuideHandle } from "./guide-handles.js";
import type { PendoOptions } from "./settings.js";

/** What Pendo passes to listeners of the page: data, guides or elements. */
export type PageValue = Value | CapturedEvent | GuideHandle;
export type PageListener =
  | ((...values: never[]) => Promise<Value>)
  | ((...values: never[]) => Value)
  | ((...values: never[]) => void);
type LooseListener = (...values: PageValue[]) => Value;

/** The answers of these listeners decide whether something may show. */
const deciding = ["validateGuide", "validateLauncher", "validateGlobalScript"];
const segmentTopics = [
  "segmentFlagsUpdated",
  "segmentFlagsReady",
  "segmentFlagsError",
] as const;
const names = [
  "ready",
  "onClickCaptured",
  "onEventCaptured",
  "deliverablesLoaded",
  "guidesFailed",
  "guidesLoaded",
  ...segmentTopics,
  ...deciding,
];
const announce = (name: string, detail: PageValue) =>
  document.dispatchEvent(new CustomEvent(`pendo_${name}`, { detail }));

/** `pendo.events`: the events that a page can follow. */
export const createPageEvents = (report: Report) => {
  const listeners = new Map<string, PageListener[]>();
  const trigger = (name: string, ...values: PageValue[]) =>
    [...(listeners.get(name) ?? [])].map((listener): PageValue => {
      try {
        // SAFETY: Each event passes the values that its listeners expect.
        return (listener as LooseListener)(...values);
      } catch (error) {
        report(
          `A listener for the Pendo event "${name}" failed`,
          errorOf(error)
        );
        return false;
      }
    });
  const triggerAsync = async (name: string, ...values: PageValue[]) =>
    await Promise.all(
      trigger(name, ...values).map(async (answer) => {
        const settled = await answer;
        if (settled === false) {
          throw new Error(`A listener refused the Pendo event "${name}"`);
        }
        return settled;
      })
    );
  const on = (name: string, listener: PageListener) => {
    const known = listeners.get(name) ?? [];
    if (!known.includes(listener)) {
      listeners.set(name, [...known, listener]);
    }
  };
  const off = (name: string, listener?: PageListener) => {
    listeners.set(
      name,
      listener
        ? (listeners.get(name) ?? []).filter((item) => item !== listener)
        : []
    );
  };
  const once = (name: string, listener: PageListener) => {
    const first = (...values: PageValue[]) => {
      off(name, first);
      // SAFETY: Each event passes the values that its listeners expect.
      return (listener as LooseListener)(...values);
    };
    on(name, first);
  };
  const api = {
    addEventListener: on,
    off(name: string, listener?: PageListener) {
      off(name, listener);
      return api;
    },
    on(name: string, listener: PageListener) {
      on(name, listener);
      return api;
    },
    once(name: string, listener: PageListener) {
      once(name, listener);
      return api;
    },
    one(name: string, listener: PageListener) {
      once(name, listener);
      return api;
    },
    removeEventListener: off,
    trigger,
    triggerAsync,
    ...Object.fromEntries(
      names.map((name) => [
        name,
        (first?: PageListener | PageValue, ...rest: PageValue[]) => {
          if (isCallable(first)) {
            on(name, first);
            return api;
          }
          return deciding.includes(name)
            ? triggerAsync(name, first, ...rest)
            : trigger(name, first, ...rest);
        },
      ])
    ),
  };
  return {
    api,
    clear: () => listeners.clear(),
    /** Tell the page what happens in this run of Pendo. */
    connect(hub: Hub) {
      hub.on("ready", () => {
        trigger("ready");
        announce("ready", null);
      });
      hub.on("deliverablesLoaded", () => {
        trigger("deliverablesLoaded");
      });
      hub.on("guidesFailed", () => {
        trigger("guidesFailed");
      });
      hub.on("guidesLoaded", () => {
        trigger("guidesLoaded");
      });
      for (const name of segmentTopics) {
        hub.on(name, (detail: Value) => {
          trigger(name, detail);
          announce(name, detail);
        });
      }
    },
    follows: (name: string) => (listeners.get(name) ?? []).length > 0,
    on,
    /** Add the listeners of the `events` option. */
    subscribe(added: PendoOptions["events"]) {
      for (const [name, listener] of Object.entries(added ?? {})) {
        if (isText(name) && names.includes(name) && isCallable(listener)) {
          on(name, listener);
        }
      }
    },
    trigger,
    triggerAsync,
  };
};
export type PageEvents = ReturnType<typeof createPageEvents>;
