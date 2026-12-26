import type { Value } from "@ownside/core/values";

import type { IntercomEvent } from "./services.js";

export type IntercomHandler = (value?: Value) => void;

/** Callbacks that the page registered. One that throws cannot stop the others. */
export const createEvents = () => {
  const handlers = new Map<IntercomEvent, IntercomHandler[]>();
  return {
    add(event: IntercomEvent, handler: IntercomHandler) {
      handlers.set(event, [...(handlers.get(event) ?? []), handler]);
    },
    clear: () => handlers.clear(),
    emit(event: IntercomEvent, value?: Value) {
      for (const handler of handlers.get(event) ?? []) {
        try {
          if (value === undefined) {
            handler();
          } else {
            handler(value);
          }
        } catch (error) {
          globalThis.reportError?.(error);
        }
      }
    },
    remove(event: IntercomEvent, handler: IntercomHandler) {
      handlers.set(
        event,
        (handlers.get(event) ?? []).filter((item) => item !== handler)
      );
    },
  };
};

export type Events = ReturnType<typeof createEvents>;
