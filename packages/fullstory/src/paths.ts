import type { Value } from "@ownside/core/values";

import { frameKey } from "./events.js";
import type { RecordedEvent } from "./events.js";
import { kinds } from "./kinds.js";

interface PathRule {
  /** The event that replaces the samples. */
  kind: number;
  /** The arguments that hold the two coordinates. */
  coordinates: [number, number];
  /** The first argument names what moved, such as an element or a finger. */
  named: boolean;
}

const rules = new Map<number, PathRule>([
  [
    kinds.mouseMove,
    { coordinates: [0, 1], kind: kinds.mousePath, named: false },
  ],
  [kinds.scroll, { coordinates: [1, 2], kind: kinds.scrollPath, named: true }],
  [
    kinds.touchMove,
    { coordinates: [1, 2], kind: kinds.touchPath, named: true },
  ],
  [
    kinds.viewport,
    { coordinates: [0, 1], kind: kinds.viewportPath, named: false },
  ],
  [
    kinds.visualOffset,
    { coordinates: [1, 2], kind: kinds.visualOffsetPath, named: true },
  ],
]);

export const isSample = (kind: number) => rules.has(kind);

/** A position over time as its ends and the slopes there. */
const curve = (samples: RecordedEvent[], argument: number): Value[] => {
  const [first, second] = samples;
  const last = samples.at(-1);
  const previous = samples.at(-2);
  if (!first || !second || !last || !previous) {
    return [];
  }
  const duration = last.When - first.When || 1;
  const at = (event: RecordedEvent) => Number(event.Args[argument]);
  return [
    at(first),
    at(last),
    (at(second) - at(first)) / ((second.When - first.When) / duration),
    (at(last) - at(previous)) / ((last.When - previous.When) / duration),
  ];
};

/** Replace the samples of every movement by one event at the time of the first. */
export const joinPaths = (events: RecordedEvent[]) => {
  const paths = new Map<string, { rule: PathRule; samples: RecordedEvent[] }>();
  const joined: RecordedEvent[] = [];
  for (const event of events) {
    const rule = rules.get(event.Kind);
    if (!rule) {
      joined.push(event);
      continue;
    }
    const key = `${frameKey(event)} ${event.Kind} ${rule.named ? String(event.Args[0]) : ""}`;
    const path = paths.get(key);
    if (!path) {
      paths.set(key, { rule, samples: [event] });
      joined.push(event);
    } else if (path.samples.at(-1)?.When === event.When) {
      const replaced = path.samples.pop();
      path.samples.push(event);
      const place = replaced ? joined.indexOf(replaced) : -1;
      if (place !== -1) {
        // The first sample stands in the result already.
        joined[place] = event;
      }
    } else {
      path.samples.push(event);
    }
  }
  for (const { rule, samples } of paths.values()) {
    const [first] = samples;
    const last = samples.at(-1);
    if (!first || !last || samples.length < 2) {
      continue;
    }
    const [_left, _top, target] = last.Args;
    first.Args = [
      last.When,
      ...(rule.named ? [first.Args[0]] : []),
      ...rule.coordinates.flatMap((argument) => curve(samples, argument)),
      ...(rule.kind === kinds.mousePath && target ? [target] : []),
    ];
    first.Kind = rule.kind;
  }
  return joined;
};
