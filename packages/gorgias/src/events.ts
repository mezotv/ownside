import type { Fields } from "@ownside/core/values";

const names = [
  "ready",
  "destroy",
  "message",
  "message:received",
  "message:sent",
  "unreadCount",
  "campaign:opened",
  "campaign:closed",
  "widget:opened",
  "widget:closed",
  "connected",
  "disconnected",
  "typing:start",
  "typing:stop",
  "cart:updated",
  "event:sent",
  "conversation-starter:closed",
] as const;
export type GorgiasEvent = (typeof names)[number];
export type GorgiasHandler = (detail?: Fields) => void;

const known = new Set<string>(names);
const isKnown = (name: string): name is GorgiasEvent => known.has(name);

const check = (name: string): name is GorgiasEvent => {
  if (isKnown(name)) {
    return true;
  }
  console.warn(
    `The event "${name}" is not supported by the GorgiasChat event system`
  );
  return false;
};

/** The event system behind `on` and `off`. Handlers survive consent changes. */
export const createEvents = (
  onEvent?: (name: GorgiasEvent, ...details: Parameters<GorgiasHandler>) => void
) => {
  const handlers = new Map<GorgiasEvent, GorgiasHandler[]>();
  const deliver = (
    name: GorgiasEvent,
    details: Parameters<GorgiasHandler>,
    signal?: AbortSignal
  ) => {
    if (signal?.aborted) {
      return;
    }
    onEvent?.(name, ...details);
    for (const handler of handlers.get(name) ?? []) {
      if (signal?.aborted) {
        return;
      }
      try {
        handler(...details);
      } catch (error) {
        console.error(error);
      }
    }
  };
  return {
    clear: () => handlers.clear(),
    /** Events of one run. A handler that ends the run is the last one to hear from it. */
    during: (signal: AbortSignal) => ({
      emit: (name: GorgiasEvent, ...details: Parameters<GorgiasHandler>) =>
        deliver(name, details, signal),
    }),
    emit: (name: GorgiasEvent, ...details: Parameters<GorgiasHandler>) =>
      deliver(name, details),
    off(name: string, handler?: GorgiasHandler) {
      if (check(name)) {
        handlers.set(
          name,
          handler
            ? (handlers.get(name) ?? []).filter((item) => item !== handler)
            : []
        );
      }
    },
    on(name: string, handler: GorgiasHandler) {
      if (check(name)) {
        handlers.set(name, [...(handlers.get(name) ?? []), handler]);
      }
    },
  };
};
export type EventSystem = ReturnType<typeof createEvents>;
export type Events = Pick<EventSystem, "emit">;
