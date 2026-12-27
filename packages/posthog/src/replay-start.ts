import { matchesFilters, matchesPattern } from "./property-match.js";
import type { TriggerKind } from "./replay-conditions.js";
import type { TriggerGroup } from "./replay-settings.js";
import type { Properties } from "./values.js";

export type Override = "event" | "flag" | "sampling" | "url";

/** Only the group ID and the rules used for this match need to survive a refresh. */
export const groupMatchKey = (group: TriggerGroup, kind: TriggerKind) =>
  JSON.stringify([
    group.id,
    group.filters,
    kind === "event" ? group.events : group.urls,
  ]);

export const matchesGroupEvent = (
  group: TriggerGroup,
  event: string,
  properties: Properties,
  person: Properties
) =>
  group.events.some(
    ({ filters, name }) =>
      name === event && matchesFilters(filters, properties, person)
  ) && matchesFilters(group.filters, properties, person);

export const matchesGroupUrl = (
  group: TriggerGroup,
  url: string,
  person: Properties
) =>
  group.urls.some((rule) => matchesPattern(url, rule)) &&
  matchesFilters(group.filters, undefined, person);

/** Retain only matching rules, never the address or event payloads. */
export interface ReplayStart {
  sessionId: string;
  overrides: Set<Override>;
  projectMatches: Map<string, { kind: TriggerKind; rule: string }>;
  eventGroups: Set<string>;
  urlGroups: Set<string>;
}
