import { isCallable } from "@ownside/core/callable";
import { EventType } from "@ownside/replay/protocol";
import type { Json, ReplayEvent } from "@ownside/replay/protocol";

import { wallSeconds } from "./clock.js";
import { isPrimitive, isString } from "./detail.js";
import type { Detail } from "./detail.js";
import type { Breadcrumb } from "./events.js";
import { normalize } from "./normalize.js";

/** An event that Sentry adds to the recording, such as a breadcrumb. */
export interface CustomReplayEvent {
  type: typeof EventType.Custom;
  timestamp: number;
  data: { tag: string; payload: Json; metric?: boolean };
}
export type RecordedEvent = ReplayEvent | CustomReplayEvent;

/** Replay data mixes seconds and milliseconds. */
export const toMilliseconds = (timestamp: number) =>
  timestamp > 9_999_999_999 ? timestamp : timestamp * 1000;

/** Remove everything that JSON leaves out. */
export const toJson = <Item>(item: Item): Json =>
  JSON.parse(JSON.stringify(item) ?? "null");

export const customEvent = <Payload>(
  tag: string,
  payload: Payload,
  timestamp: number
): CustomReplayEvent => ({
  data: { payload: toJson(payload), tag },
  timestamp,
  type: EventType.Custom,
});

export type ReplayBreadcrumb = Breadcrumb & {
  timestamp: number;
  type: string;
};
export const createBreadcrumb = (breadcrumb: Breadcrumb): ReplayBreadcrumb => ({
  timestamp: wallSeconds(),
  type: "default",
  ...breadcrumb,
});

const longestArgument = 5000;
const shortenArgument = (value: Detail) => {
  if (isString(value)) {
    return value.length > longestArgument
      ? { cut: true, value: `${value.slice(0, longestArgument)}\u2026` }
      : { cut: false, value };
  }
  if (isPrimitive(value) || isCallable(value)) {
    return { cut: false, value };
  }
  const plain = normalize(value, 7);
  if ((JSON.stringify(plain)?.length ?? 0) > longestArgument) {
    const text = JSON.stringify(plain, null, 2).slice(0, longestArgument);
    return { cut: true, value: `${text}\u2026` };
  }
  return { cut: false, value: plain };
};
const shortenConsole = (breadcrumb: Breadcrumb): ReplayBreadcrumb => {
  const values = breadcrumb.data?.arguments;
  if (!Array.isArray(values) || values.length === 0) {
    return createBreadcrumb(breadcrumb);
  }
  const shortened = values.map(shortenArgument);
  const data = {
    ...breadcrumb.data,
    arguments: shortened.map(({ value }) => value),
  };
  return createBreadcrumb({
    ...breadcrumb,
    data: shortened.some(({ cut }) => cut)
      ? { ...data, _meta: { warnings: ["CONSOLE_ARG_TRUNCATED"] } }
      : data,
  });
};

/** Requests and clicks are recorded in more detail, so their breadcrumbs are skipped. */
const skipped = new Set(["fetch", "sentry.event", "sentry.transaction", "xhr"]);
export const fromScopeBreadcrumb = (breadcrumb: Breadcrumb) => {
  const { category } = breadcrumb;
  if (!category || skipped.has(category) || category.startsWith("ui.")) {
    return;
  }
  return category === "console"
    ? shortenConsole(breadcrumb)
    : createBreadcrumb(breadcrumb);
};
