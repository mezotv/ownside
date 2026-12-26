import type { Clock } from "./clock.js";
import { Kind } from "./codes.js";
import type { Entry, Field } from "./codes.js";

const dimensionLimit = 128;

const flatten = <Value extends Field>(values: ReadonlyMap<number, Value>) =>
  [...values]
    .toSorted(([left], [right]) => left - right)
    .flatMap<Field>(([name, value]) => [name, value]);

/** Keep the numbers and labels that summarize a page, and report each change once. */
export const createTally = (clock: Clock, onOverflow: () => void) => {
  const totals = new Map<number, number>();
  const changed = new Map<number, number>();
  const labels = new Map<number, Set<string>>();
  const fresh = new Map<number, string[]>();
  let overflowed = false;
  const add = (metric: number, amount: number) => {
    totals.set(metric, (totals.get(metric) ?? 0) + amount);
    changed.set(metric, (changed.get(metric) ?? 0) + amount);
  };
  return {
    add,
    count: (metric: number) => add(metric, 1),
    dimensions(): Entry | undefined {
      if (!fresh.size) {
        return;
      }
      const entry: Entry = [clock(), Kind.Dimension, ...flatten(fresh)];
      fresh.clear();
      overflowed = false;
      return entry;
    },
    label(dimension: number, value: Field) {
      if (!value) {
        return;
      }
      const text = String(value);
      const seen = labels.get(dimension) ?? new Set();
      labels.set(dimension, seen);
      if (seen.has(text)) {
        return;
      }
      if (seen.size > dimensionLimit) {
        if (!overflowed) {
          overflowed = true;
          onOverflow();
        }
        return;
      }
      seen.add(text);
      fresh.set(dimension, [...(fresh.get(dimension) ?? []), text]);
    },
    max(metric: number, value: number | null | undefined) {
      if (value === null || value === undefined || Number.isNaN(value)) {
        return;
      }
      const highest = totals.get(metric) ?? 0;
      if (value > highest || highest === 0) {
        totals.set(metric, value);
        changed.set(metric, value);
      }
    },
    metrics(): Entry | undefined {
      if (!changed.size) {
        return;
      }
      const rounded = new Map(
        [...changed].map(([name, value]) => [name, Math.round(value)])
      );
      changed.clear();
      return [clock(), Kind.Metric, ...flatten(rounded)];
    },
  };
};
export type Tally = ReturnType<typeof createTally>;
