import { isCallable } from "@ownside/core/callable";
import { isFields } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

export interface HubEvent {
  handleObj: {
    handler: HubListener;
    isTrigger: true;
    origType: string;
    type: string;
  };
  timeStamp: number;
  type: string;
}
export type HubListener = (event: HubEvent, ...details: Value[]) => void;
interface Entry {
  listener: HubListener;
  once: boolean;
}

/** The publish and subscribe channel behind `DY.API("sub")` and `DY.API("pub")`. */
export const createHub = (
  signal: AbortSignal,
  fail: (name: string, message: string) => void
) => {
  const topics = new Map<string, Entry[]>();
  const entriesOf = (topic: string) => topics.get(topic) ?? [];
  const add = (topic: string, listener: HubListener, once = false) => {
    if (isCallable(listener)) {
      const name = encodeURIComponent(topic);
      topics.set(name, [...entriesOf(name), { listener, once }]);
    }
  };
  const off = (topic: string, listener?: HubListener) => {
    const name = encodeURIComponent(topic);
    topics.set(
      name,
      listener
        ? entriesOf(name).filter((entry) => entry.listener !== listener)
        : []
    );
  };
  return {
    clear: () => topics.clear(),
    off,
    on: (topic: string, listener: HubListener) => add(topic, listener),
    once: (topic: string, listener: HubListener) => add(topic, listener, true),
    publish(topic: string, ...details: Value[]) {
      const type = encodeURIComponent(topic);
      const entries = entriesOf(type);
      topics.set(
        type,
        entries.filter(({ once }) => !once)
      );
      for (const { listener } of entries) {
        // An earlier listener can withdraw consent.
        if (signal.aborted) {
          return;
        }
        const handleObj = {
          handler: listener,
          isTrigger: true,
          origType: type,
          type,
        } as const;
        try {
          listener({ handleObj, timeStamp: Date.now(), type }, ...details);
        } catch (error) {
          fail(`subscriber of ${type}`, String(error));
        }
      }
    },
  };
};
export type Hub = ReturnType<typeof createHub>;

export const isRecord = (value: Value | undefined): value is Fields =>
  value !== undefined && isFields(value);
