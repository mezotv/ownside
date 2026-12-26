import type { Tracker } from "../tracker.js";

/** Matomo keeps for the visit which recordings the visitor takes part in. */
const cookie = "hsr";

export const readDecisions = (tracker: Tracker) =>
  String(tracker.getCookie(cookie) || "")
    .split("_")
    .map((entry) => entry.split(".").map(Number))
    .flatMap(([id, value, ...rest]) =>
      id !== undefined && value !== undefined && rest.length === 0
        ? [{ id, value }]
        : []
    );
export const decisionFor = (tracker: Tracker, id: number) =>
  readDecisions(tracker).find((entry) => entry.id === id)?.value;

export const keepDecision = (tracker: Tracker, id: number, value: number) => {
  const known = readDecisions(tracker);
  const isKnown = known.some((entry) => entry.id === id);
  const kept = known
    .map((entry) => `${entry.id}.${entry.id === id ? value : entry.value}_`)
    .join("");
  tracker.setSessionCookie(cookie, isKnown ? kept : `${kept}${id}.${value}`);
};
