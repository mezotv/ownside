import { memberOf } from "@ownside/core/forms";

import { Metric } from "./codes.js";
import type { Tally } from "./tally.js";
import type { Tree } from "./tree.js";

/** One DOM change, as the browser or a patched method reported it. */
export interface Change {
  addedNodes: readonly Node[];
  attributeName: string | null;
  removedNodes: readonly Node[];
  target: Node;
  type: MutationRecordType;
}
interface Repeat {
  batch: number;
  count: number;
  removed?: readonly Node[];
}
export interface Held {
  change: Change;
  time: number;
}

const threshold = 10;
const patience = 3000;
const lifetime = 30_000;
const capacity = 10_000;
const names = (nodes: readonly Node[]) =>
  nodes.map((node) => memberOf(node, "nodeName")).join(",");

/**
 * Hold back changes that repeat while the visitor is idle, such as a carousel.
 * Only the latest change of each kind is recorded.
 */
export const createThrottle = (tree: Tree, tally: Tally) => {
  let repeats = new Map<string, Repeat>();
  const held = new Map<string, Held>();
  return {
    /** Return whether to wait, and the nodes that an earlier held change removed. */
    check(change: Change, now: number, time: number, activeUntil: number) {
      const parent = tree.recordOf(memberOf(change.target, "parentNode"));
      if (!parent || parent.data.tag === "HTML") {
        return { wait: false };
      }
      const key = [
        parent.selector,
        tree.recordOf(change.target)?.selector ??
          memberOf(change.target, "nodeName"),
        change.attributeName,
        names(change.addedNodes),
        names(change.removedNodes),
      ].join(",");
      const repeat = repeats.get(key) ?? { batch: now, count: 0 };
      repeats.set(key, repeat);
      const inactive = time > activeUntil;
      const removed =
        !inactive && repeat.count >= threshold ? repeat.removed : undefined;
      if (!inactive) {
        repeat.count = 1;
      } else if (repeat.batch !== now) {
        repeat.count += 1;
      }
      repeat.batch = now;
      if (repeat.count < threshold) {
        return { removed, wait: false };
      }
      repeat.removed = change.removedNodes;
      const wait = now <= time + patience;
      if (wait) {
        held.set(key, { change, time });
      }
      return { removed, wait };
    },
    held,
    prune(now: number) {
      if (repeats.size > capacity) {
        repeats = new Map();
        tally.count(Metric.HistoryReset);
      }
      for (const [key, { batch }] of repeats) {
        if (now > batch + lifetime) {
          repeats.delete(key);
        }
      }
    },
  };
};
