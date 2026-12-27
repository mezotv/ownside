import { randomId } from "@ownside/core/crypto";

import type { Issue, Status } from "./issues.js";
import type { Choice } from "./types.js";
import type { Outcome, PageReason, Purpose } from "./vendor.js";

/** What happened inside `createOwnside`. It has the names of fields, never their values. */
export type Activity =
  | { type: "consent"; purpose: Purpose; choice: Choice | "unknown" }
  | { type: "page"; reason: PageReason }
  | { type: "event"; id: string; name: string; fields: readonly string[] }
  | {
      type: "outcome";
      /** The `seq` of the event or page. An ID can repeat, because the caller chooses it. */
      ref: number;
      vendor: string;
      outcome: Outcome;
      phase: "first" | "after_queue" | "discarded";
    }
  | { type: "vendor"; vendor: string; status: Status }
  | { type: "issue"; issue: Issue };
export type ActivityRecord = Activity & {
  seq: number;
  instance: string;
  time: number;
};
type Listener = (record: ActivityRecord) => void;

const listenerKey = Symbol.for("@ownside/devtools");
// SAFETY: Only developer tools set the key, and it is absent at first.
const page = globalThis as typeof globalThis & { [listenerKey]?: Listener };

/**
 * Collect records while an operation runs and pass them on after it. Without a
 * listener on the page, no record is built and nothing is kept.
 */
export const createActivity = () => {
  const waiting: ActivityRecord[] = [];
  let instance: string | undefined;
  let sequence = 0;
  let delivering = false;
  const deliver = () => {
    if (delivering) {
      return;
    }
    delivering = true;
    for (const record of waiting.splice(0)) {
      try {
        page[listenerKey]?.(record);
      } catch {
        // A tool must not break the page.
      }
    }
    delivering = false;
    // What a listener causes goes out in a later task, so it cannot loop here.
    if (waiting.length) {
      setTimeout(deliver, 0);
    }
  };
  return {
    deliver,
    isWatched: () => page[listenerKey] !== undefined,
    /** Returns the number that outcomes use to refer to this record. */
    write(build: () => Activity) {
      sequence += 1;
      if (page[listenerKey]) {
        instance ??= randomId();
        waiting.push({
          ...build(),
          instance,
          seq: sequence,
          time: Date.now(),
        });
      }
      return sequence;
    },
  };
};
