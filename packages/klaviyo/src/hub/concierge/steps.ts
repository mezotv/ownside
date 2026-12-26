import type { Fields } from "@ownside/core/values";

import type { Search } from "./guide.js";

export type Start = { objective: string } | { query: string };

export interface Filter {
  id: number;
  text: string;
}
/** One search, with the words that narrowed the ones before it. */
export interface Step {
  /** How many of the filters the earlier results already had. */
  applied: number;
  /** The results without any filter. */
  base: Fields | null;
  filters: Filter[];
  previous: Fields | null;
  query: string;
}

export const firstStep = (start: Start): Step | undefined =>
  "query" in start
    ? {
        applied: 0,
        base: null,
        filters: [],
        previous: null,
        query: start.query,
      }
    : undefined;

export const searchOf = (start: Start, step: Step | undefined): Search =>
  step ?? ("query" in start ? { previous: null, query: start.query } : start);

/**
 * The search with one more filter. It narrows the last results, or the ones before when
 * the last search found nothing to narrow. The same search stays the same step.
 */
export const narrow = (
  step: Step | undefined,
  text: string,
  id: number,
  refineWith: Fields | undefined
): Step => {
  const previous = refineWith ?? step?.previous ?? null;
  if (step && text === step.query && previous === step.previous) {
    return step;
  }
  const filters = step?.filters ?? [];
  const kept = refineWith ? filters : filters.slice(0, step?.applied ?? 0);
  return {
    applied: kept.length,
    base: kept.length > 0 ? (step?.base ?? null) : previous,
    filters: previous ? [...kept, { id, text }] : [],
    previous,
    query: text,
  };
};

/** The search without one of its filters, or nothing when it was the only one. */
export const widen = (step: Step, id: number): Step | undefined => {
  const filters = step.filters.filter((filter) => filter.id !== id);
  return filters.length === 0
    ? undefined
    : {
        applied: 0,
        base: step.base,
        filters,
        previous: step.base,
        query: filters.map(({ text }) => text).join(", "),
      };
};
