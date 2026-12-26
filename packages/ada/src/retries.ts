import { pause, quietly } from "@ownside/core/async";

import { retryTime } from "./voice-rules.js";
import type { Answer } from "./wire.js";

interface Plan {
  /** Milliseconds for all attempts together. */
  budget?: number | undefined;
  signal: AbortSignal;
  /** Milliseconds to wait before each further attempt. */
  waits: () => readonly number[];
}

const least = 10_000;
const patient = new Set([429, 503]);

/** Statuses that can go away by themselves. Zero means that no answer arrived. */
export const passes = (status: number) =>
  status === 0 || status === 408 || status === 429 || status >= 500;

/** Repeat a call that the visitor cannot do without. */
export const persist = async (
  attempt: (remaining: number) => Promise<Answer>,
  { budget = Number.POSITIVE_INFINITY, signal, waits }: Plan
): Promise<Answer> => {
  const end = Date.now() + budget;
  let answer = await attempt(budget);
  for (const wait of waits()) {
    const { ok, retryAfter, status } = answer;
    if (ok || !passes(status) || signal.aborted) {
      break;
    }
    const now = Date.now();
    const asked = patient.has(status) ? retryTime(retryAfter, now) - now : 0;
    const delay = Math.max(wait, asked);
    if (end - now - delay < least) {
      break;
    }
    // oxlint-disable-next-line no-await-in-loop -- A new attempt waits for the one before it.
    await quietly(pause(signal, delay));
    if (signal.aborted) {
      break;
    }
    // oxlint-disable-next-line no-await-in-loop -- A new attempt waits for the one before it.
    answer = await attempt(end - Date.now());
  }
  return answer;
};

export const sessionPlan = { budget: 35_000, waits: () => [300, 1000] };
/** Visitors who arrive together do not all come back at the same time. */
export const settingsPlan = {
  waits: () => [250, 750].map((wait) => wait * (0.5 + Math.random() / 2)),
};
