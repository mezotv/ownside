import { EventType, IncrementalSource } from "@ownside/replay/protocol";
import type {
  Attributes,
  MutationData,
  ReplayEvent,
} from "@ownside/replay/protocol";

const capacity = 20;
const refillPerSecond = 4;
const unitSize = 256;
const heldLimit = 1024 * 1024;
const idleLimit = 5000;
/** Changes of these attributes are visible, so they are never delayed. */
const urgent = new Set([
  "aria-hidden",
  "aria-invalid",
  "data-replay-label",
  "hidden",
  "open",
  "role",
  "type",
]);

interface Budget {
  at: number;
  tokens: number;
}
const sizeOf = (attributes: Attributes) => JSON.stringify(attributes).length;

/** Hold back attributes that an animation changes all the time, and keep their last value. */
export const createThrottle = (onOverflow: () => void) => {
  const budgets = new Map<number, Budget>();
  const held = new Map<number, { attributes: Attributes; bytes: number }>();
  let heldBytes = 0;

  const spend = (id: number, now: number, attributes: Attributes) => {
    const budget = budgets.get(id) ?? { at: now, tokens: capacity };
    budgets.set(id, budget);
    const refill = ((now - budget.at) / 1000) * refillPerSecond;
    budget.tokens = Math.min(capacity, budget.tokens + refill);
    budget.at = now;
    const cost = Math.min(
      capacity,
      1 + Math.floor(sizeOf(attributes) / unitSize)
    );
    if (budget.tokens < cost) {
      return false;
    }
    budget.tokens -= cost;
    return true;
  };
  const reset = () => {
    held.clear();
    heldBytes = 0;
  };
  const release = (id: number) => {
    heldBytes -= held.get(id)?.bytes ?? 0;
    held.delete(id);
  };
  const limit = (data: MutationData, now: number) => {
    data.attributes = data.attributes.flatMap(({ attributes, id }) => {
      const merged = { ...held.get(id)?.attributes, ...attributes };
      if (spend(id, now, merged)) {
        release(id);
        return [{ attributes: merged, id }];
      }
      const entries = Object.entries(merged);
      const waiting = Object.fromEntries(
        entries.filter(([name]) => !urgent.has(name))
      );
      const immediate = Object.fromEntries(
        entries.filter(([name]) => urgent.has(name))
      );
      release(id);
      if (Object.keys(waiting).length) {
        const bytes = 3 * sizeOf(waiting);
        held.set(id, { attributes: waiting, bytes });
        heldBytes += bytes;
      }
      return Object.keys(immediate).length
        ? [{ attributes: immediate, id }]
        : [];
    });
    if (heldBytes > heldLimit) {
      onOverflow();
    }
    const { adds, attributes, removes, texts } = data;
    return Boolean(
      adds.length + attributes.length + removes.length + texts.length
    );
  };

  return {
    /** Returns false when nothing of the event is left. */
    accept: (event: ReplayEvent) =>
      event.type !== EventType.IncrementalSnapshot ||
      event.data.source !== IncrementalSource.Mutation ||
      limit(event.data, event.timestamp),
    prune(now: number) {
      for (const [id, { at }] of budgets) {
        if (now - at >= idleLimit) {
          budgets.delete(id);
        }
      }
    },
    /** Drop what is held, because a new snapshot contains it. */
    reset() {
      reset();
      budgets.clear();
    },
    /** Take the held attributes as one event. */
    take(timestamp: number): ReplayEvent | undefined {
      if (!held.size) {
        return;
      }
      const attributes = Array.from(held, ([id, item]) => ({
        attributes: item.attributes,
        id,
      }));
      reset();
      return {
        data: {
          adds: [],
          attributes,
          removes: [],
          source: IncrementalSource.Mutation,
          texts: [],
        },
        timestamp,
        type: EventType.IncrementalSnapshot,
      };
    },
  };
};
