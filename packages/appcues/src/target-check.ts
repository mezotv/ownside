import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";

import { matchesAddress } from "./addresses.js";
import { activity } from "./events.js";
import type { Hub } from "./hub.js";
import { findTarget, hasText, isOwn, queryDeep } from "./locate.js";
import type { CustomEvent, CustomEventTarget } from "./settings.js";

const sampleRate = 0.05;
const wait = 5000;
const idleLimit = 2000;
const mostTargets = 50;
const mostElements = 200;
const budget = 8;
const mostReports = 10;
const mostOnPage = 500;
const reported = new Set<string>();

interface Item {
  event: CustomEvent;
  index: number;
  target: CustomEventTarget;
}
type Result = "found" | "invalid_selector" | "not_found" | "unchecked";

const checkTarget = (
  { selector = {} }: CustomEventTarget,
  isLate: () => boolean
): Result => {
  let found: Element[] = [];
  try {
    found = queryDeep(selector.selector ?? "");
  } catch {
    return "invalid_selector";
  }
  const accepts = (item: Element) =>
    !isOwn(item) && hasText(item, selector.text_filter);
  if (Object.hasOwn(selector, "order_filter")) {
    if (found.length > mostElements || isLate()) {
      return "unchecked";
    }
    const wanted = findTarget(selector);
    return found.some((item) => item === wanted && accepts(item))
      ? "found"
      : "not_found";
  }
  for (const [index, item] of found.entries()) {
    if (index >= mostElements || isLate()) {
      return "unchecked";
    }
    if (accepts(item)) {
      return "found";
    }
  }
  return "not_found";
};

/** Report targets of custom events that a page no longer has, for one visit in twenty. */
export const startTargetCheck = (
  signal: AbortSignal,
  hub: Hub,
  events: CustomEvent[],
  url: string
) => {
  const items = events
    .filter(({ urls = [] }) => !urls.includes("*"))
    .flatMap((event) =>
      (event.targets ?? []).map((target, index): Item => ({
        event,
        index,
        target,
      }))
    );
  if (items.length === 0 || Math.random() >= sampleRate) {
    return;
  }
  const check = () => {
    if (
      signal.aborted ||
      location.href !== url ||
      document.visibilityState !== "visible"
    ) {
      return;
    }
    const start = performance.now();
    const isLate = () => performance.now() - start >= budget;
    const first = Math.floor(Math.random() * items.length);
    const missing: (Item & { reason: Result })[] = [];
    let checked = 0;
    let truncated = false;
    for (const item of [...items.slice(first), ...items.slice(0, first)]) {
      if (checked >= mostTargets || isLate()) {
        truncated = true;
        break;
      }
      const reason = checkTarget(item.target, isLate);
      if (reason === "unchecked") {
        truncated = true;
        continue;
      }
      checked += 1;
      if (reason !== "found") {
        missing.push({ ...item, reason });
      }
    }
    const durationMs = Math.round((performance.now() - start) * 10) / 10;
    const page = `${location.pathname}${location.hash}`;
    const keyOf = ({ event, index }: Item) =>
      `${event.id ?? event.name}|${index}|${page}`;
    const reports = missing
      .filter((item) => !reported.has(keyOf(item)))
      .slice(0, Math.min(mostReports, mostOnPage - reported.size));
    if (reports.length === 0) {
      return;
    }
    hub.send({
      events: reports.map(({ event, index, reason, target }) => {
        const details: Fields = {
          checkedTargets: checked,
          durationMs,
          eventId: event.id,
          eventName: event.name,
          eventTargetCount: event.targets?.length,
          interaction: target.event,
          reason,
          sampleRate,
          selector: target.selector?.selector,
          targetIndex: index,
          url,
          urlPattern: event.urls?.find((pattern) =>
            matchesAddress(pattern, url)
          ),
        };
        return activity(
          "appcues:v2:ctt_target_unmatched",
          truncated ? { ...details, truncated } : details
        );
      }),
    });
    for (const item of reports) {
      reported.add(keyOf(item));
    }
  };
  later(signal, wait, () => {
    if ("requestIdleCallback" in window) {
      requestIdleCallback(check, { timeout: idleLimit });
    } else {
      later(signal, 0, check);
    }
  });
};
