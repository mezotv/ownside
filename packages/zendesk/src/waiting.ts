import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";
import { fieldsOf, numberOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Core } from "./core.js";
import { findConversation } from "./state.js";

const noticeLength = 5000;
interface Estimate {
  position?: number | undefined;
  lower?: number | undefined;
  upper?: number | undefined;
}
const estimateOf = (position: Fields[string], time: Fields[string]) => {
  const { lower, max, min, upper } = fieldsOf(time);
  return {
    lower: numberOf(lower) ?? numberOf(min),
    position: numberOf(position),
    upper: numberOf(upper) ?? numberOf(max),
  } satisfies Estimate;
};

/** Tell visitors how long they wait for a person. */
export const createWaiting = (core: Core) => {
  const { config, labels, rest, state } = core;
  const estimates = new Map<string, Estimate>();
  const timers = new Map<string, () => void>();
  let connected: string | undefined;
  const enabled = config.wait.position || config.wait.time;

  const keep = (id: string, next: Estimate) => {
    const last = estimates.get(id);
    const grows =
      config.wait.onlyDecreasing &&
      last?.position !== undefined &&
      next.position !== undefined &&
      next.position > last.position;
    estimates.set(id, grows ? { ...next, position: last.position } : next);
    core.changed();
  };
  const stop = (id: string) => {
    timers.get(id)?.();
    timers.delete(id);
    estimates.delete(id);
  };
  const ask = async (id: string) => {
    const { data } = await rest.send({
      hosted: true,
      path: `/api/services/end_user_connector/wait_time/conversations/${id}`,
    });
    const reply = fieldsOf(data.data);
    if (timers.has(id)) {
      keep(id, estimateOf(reply.queue_position, reply.response_time));
    }
  };
  const poll = (id: string) => {
    timers.get(id)?.();
    timers.set(
      id,
      later(core.visit(), config.wait.polling * 1000, async () => {
        await quietly(ask(id));
        if (timers.has(id) && findConversation(state, id)) {
          poll(id);
        }
      })
    );
  };
  return {
    assigned(id: string) {
      stop(id);
      if (enabled) {
        connected = id;
        later(core.visit(), noticeLength, () => {
          connected = undefined;
          core.changed();
        });
      }
    },
    clear() {
      for (const id of timers.keys()) {
        stop(id);
      }
      estimates.clear();
      connected = undefined;
    },
    notice(id: string) {
      if (connected === id) {
        return labels.queueAssigned;
      }
      const { lower, position, upper } = estimates.get(id) ?? {};
      return [
        config.wait.time && lower !== undefined && upper !== undefined
          ? labels.queueTime(lower, upper)
          : "",
        config.wait.position && position !== undefined
          ? labels.queuePosition(position - 1)
          : "",
      ]
        .filter(Boolean)
        .join(" ");
    },
    queued(id: string, data: Fields) {
      if (!enabled) {
        return;
      }
      connected = undefined;
      const estimate = estimateOf(data.queuePosition, data.responseTime);
      keep(id, estimate);
      poll(id);
      if (estimate.position === undefined && estimate.upper === undefined) {
        void quietly(ask(id));
      }
    },
    stop,
  };
};
export type Waiting = ReturnType<typeof createWaiting>;
