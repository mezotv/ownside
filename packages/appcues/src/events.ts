import { isPresent } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/** An event as Appcues' API receives it. */
export interface ActivityEvent {
  attributes: Fields;
  /** The page of an event that is sent later. */
  context?: Fields;
  name: string;
  timestamp: number;
}
/** An event as page listeners receive it. */
export interface PageEvent extends Fields {
  id: string;
  name?: string;
}

export const pageViewName = "appcues:page_view";
export const activity = (
  name: string,
  attributes: Fields = {},
  timestamp = Date.now()
): ActivityEvent => ({ attributes, name, timestamp });
export const pageView = (attributes: Fields = {}) =>
  activity(pageViewName, { ...attributes, url: location.href });

const titleOf = (id: string) =>
  id
    .split("_")
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join(" ");
export const pageEvent = (
  id: string,
  attributes: Fields,
  name = titleOf(id)
): PageEvent => ({ ...attributes, id, name });

const kept = new Set(["actionId", "id", "name", "timestamp"]);
/** Turn a page event into the message for the API. */
export const toActivity = (event: Fields): ActivityEvent =>
  activity(
    `appcues:${String(event.id)}`,
    Object.fromEntries(Object.entries(event).filter(([key]) => !kept.has(key))),
    Number(event.timestamp ?? Date.now())
  );

/** Members that Appcues leaves out when they are absent. */
export const given = (entries: Record<string, Value>): Fields =>
  Object.fromEntries(
    Object.entries(entries).filter(([, value]) => isPresent(value))
  );
