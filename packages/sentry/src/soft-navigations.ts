import type { Metric, SoftNavigationEntry } from "@ownside/core/vitals";

import type { Client } from "./client.js";
import { isEventEntry } from "./interactions.js";
import { names } from "./names.js";
import { watchEntries } from "./performance-entries.js";
import type { Span } from "./quiet-span.js";

const keep = 5;
const tolerance = 5;

const remember = (map: Map<number, Span>, id: number, span: Span) => {
  map.delete(id);
  map.set(id, span);
  const [oldest] = map.keys();
  if (map.size > keep && oldest !== undefined) {
    map.delete(oldest);
  }
};
const isSoftNavigation = (
  entry: PerformanceEntry
): entry is SoftNavigationEntry => entry.entryType === "soft-navigation";

/**
 * Match navigations that the browser detects with the navigation spans that the
 * history API started. Both name the interaction that caused them.
 */
export class SoftNavigations {
  readonly #byInteraction = new Map<number, Span>();
  readonly #byNavigation = new Map<number, Span>();
  #lastInput: number | undefined;
  #waitingSpan: { span: Span; time: number } | undefined;
  #waitingInput: { id: number; time: number } | undefined;

  constructor(client: Client) {
    const { hub } = client;
    for (const name of ["click", "keydown"]) {
      window.addEventListener(
        name,
        ({ isTrusted, timeStamp }) => {
          if (isTrusted) {
            this.#lastInput = timeStamp;
          }
        },
        { capture: true, passive: true, signal: hub.signal }
      );
    }
    client.on("spanStart", (span) => {
      if (span.getSpanJSON().attributes[names.op] === "navigation") {
        this.#onSpan(span);
      }
    });
    const onEvents = (entries: PerformanceEntryList) => {
      for (const entry of entries) {
        if (isEventEntry(entry) && entry.interactionId) {
          this.#onInteraction(entry.interactionId, entry.startTime);
        }
      }
    };
    watchEntries(hub, "event", onEvents);
    watchEntries(hub, "first-input", onEvents);
    watchEntries(hub, "soft-navigation", (entries) => {
      for (const entry of entries) {
        const span =
          isSoftNavigation(entry) && entry.interactionId !== undefined
            ? this.#byInteraction.get(entry.interactionId)
            : undefined;
        if (span && isSoftNavigation(entry)) {
          remember(this.#byNavigation, entry.navigationId, span);
          span.setAttribute(names.navigationId, entry.navigationId);
        }
      }
    });
  }
  #onSpan(span: Span) {
    this.#waitingSpan = undefined;
    const time = this.#lastInput;
    if (time === undefined) {
      return;
    }
    if (this.#waitingInput?.time === time) {
      remember(this.#byInteraction, this.#waitingInput.id, span);
      this.#waitingInput = undefined;
      return;
    }
    this.#waitingSpan = { span, time };
  }
  #onInteraction(id: number, start: number) {
    const waiting = this.#waitingSpan;
    if (waiting && Math.abs(start - waiting.time) <= tolerance) {
      remember(this.#byInteraction, id, waiting.span);
      this.#waitingSpan = undefined;
      return;
    }
    const time = this.#lastInput;
    if (
      !this.#byInteraction.has(id) &&
      time !== undefined &&
      Math.abs(start - time) <= tolerance
    ) {
      this.#waitingInput = { id, time };
    }
  }
  spanFor({ navigationId, navigationInteractionId }: Metric) {
    return (
      this.#byNavigation.get(navigationId) ??
      (navigationInteractionId === undefined
        ? undefined
        : this.#byInteraction.get(navigationInteractionId))
    );
  }
}
