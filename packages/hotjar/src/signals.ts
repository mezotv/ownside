import type { Fields } from "@ownside/core/values";

type Listener = (detail: Fields) => void;

/**
 * Let the parts of the tag tell each other what happened on the page. The first
 * listener of a name also receives what was signaled before it started to listen.
 */
export const createSignals = () => {
  const listeners = new Map<string, Set<Listener>>();
  const missed = new Map<string, Fields[]>();
  const signal = (name: string, detail: Fields = {}, keepAll = false) => {
    const group = listeners.get(name);
    if (!group) {
      // Without `keepAll` only the newest signal waits.
      missed.set(name, [...((keepAll && missed.get(name)) || []), detail]);
      return;
    }
    // Listeners can add and remove listeners while they run.
    const current = new Set(group);
    for (const listener of current) {
      listener(detail);
    }
  };
  return {
    listen(name: string, listener: Listener) {
      const group = listeners.get(name) ?? new Set();
      group.add(listener);
      listeners.set(name, group);
      const waiting = missed.get(name) ?? [];
      missed.delete(name);
      for (const detail of waiting) {
        signal(name, detail);
      }
      return () => {
        group.delete(listener);
      };
    },
    signal,
  };
};
export type Signals = ReturnType<typeof createSignals>;
