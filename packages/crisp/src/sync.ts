import { textOf } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import { childField } from "./wire.js";
import type { Wire } from "./wire.js";

/** Store conversation data with the session and learn when it was saved. */
export const createSync = (wire: Wire) => {
  const waiting = new Map<string, () => void>();
  let count = 0;
  wire.socket.on("storage:sync:updated", ({ ray }) => {
    const id = textOf(ray) ?? "";
    const done = waiting.get(id);
    waiting.delete(id);
    done?.();
  });
  return (
    type: "message" | "state",
    data: Value,
    session: string,
    done?: () => void
  ) => {
    count += 1;
    const random = Math.random().toString(36).slice(2);
    const ray = `${type}/${random}/${count}`;
    if (done) {
      waiting.set(ray, done);
    }
    wire.socket.emit("storage:sync:update", {
      data,
      ray,
      type,
      ...childField(wire, session),
    });
  };
};

export type Sync = ReturnType<typeof createSync>;
