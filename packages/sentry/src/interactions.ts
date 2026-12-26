import type { EventEntry } from "@ownside/core/vitals";

import type { Client } from "./client.js";
import { describeElement } from "./elements.js";
import { watchEntries } from "./performance-entries.js";
import type { Span } from "./quiet-span.js";

export type InteractionKind = "click" | "drag" | "hover" | "press";
const eventNames: Record<InteractionKind, string[]> = {
  click: [
    "click",
    "pointerdown",
    "pointerup",
    "mousedown",
    "mouseup",
    "touchstart",
    "touchend",
  ],
  drag: [
    "dragstart",
    "dragend",
    "drag",
    "dragenter",
    "dragleave",
    "dragover",
    "drop",
  ],
  hover: [
    "mouseover",
    "mouseout",
    "mouseenter",
    "mouseleave",
    "pointerover",
    "pointerout",
    "pointerenter",
    "pointerleave",
  ],
  press: ["keydown", "keyup", "keypress", "input"],
};
const kinds = new Map(
  Object.entries(eventNames).flatMap(([kind, events]) =>
    events.map((event): [string, InteractionKind] => [
      event,
      // SAFETY: The keys of the table are the interaction kinds.
      kind as InteractionKind,
    ])
  )
);
export const interactionKind = (event: string) => kinds.get(event);

export const isEventEntry = (entry: PerformanceEntry): entry is EventEntry =>
  "interactionId" in entry;
const unknownElement = "<unknown>";
const keepNames = 50;
const keepInteractions = 11;
const tolerance = 5;

const limitSize = <Item>(map: Map<number, Item>, most: number) => {
  const [oldest] = map.keys();
  if (map.size > most && oldest !== undefined) {
    map.delete(oldest);
  }
};

interface Interaction {
  element: string;
  span: Span | undefined;
}
/**
 * Remember what the visitor used. The element is often gone by the time the
 * browser reports how slow the interaction was.
 */
export class InteractionMemory {
  readonly #names = new Map<number, string>();
  readonly #seen = new Map<number, Interaction>();

  constructor({ hub }: Client) {
    for (const name of kinds.keys()) {
      window.addEventListener(name, (event) => this.#note(event), {
        capture: true,
        passive: true,
        signal: hub.signal,
      });
    }
    const read = (entries: PerformanceEntryList) => {
      const span = hub.scope.span?.root;
      for (const entry of entries) {
        if (isEventEntry(entry) && !this.#seen.has(entry.interactionId)) {
          this.#seen.set(entry.interactionId, {
            element: entry.target
              ? describeElement(entry.target)
              : this.#nameAt(entry.startTime),
            span,
          });
          limitSize(this.#seen, keepInteractions);
        }
      }
    };
    watchEntries(hub, "event", read);
    watchEntries(hub, "first-input", read);
  }
  find(id: number | undefined) {
    return id === undefined ? undefined : this.#seen.get(id);
  }
  #note({ target, timeStamp }: Event) {
    const time = Math.round(timeStamp);
    const element = target instanceof Node ? describeElement(target) : "";
    if (element && element !== unknownElement && !this.#names.has(time)) {
      this.#names.set(time, element);
      limitSize(this.#names, keepNames);
    }
  }
  #nameAt(start: number) {
    const time = Math.round(start);
    const exact = this.#names.get(time);
    if (exact) {
      return exact;
    }
    for (let offset = -tolerance; offset <= tolerance; offset += 1) {
      const near = this.#names.get(time + offset);
      if (near) {
        return near;
      }
    }
    return unknownElement;
  }
}
