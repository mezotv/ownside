import { fieldsOf, isPresent, listOf, textOf } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

const minute = 60_000;
const day = 24 * 60;
const week = 7 * day;

interface Span {
  /** Minutes since Monday 00:00 in the time zone of the shop. */
  start: number;
  end: number;
}

const minutesOf = (value: Value) => {
  const [hours, minutes] = (textOf(value) ?? "").split(":").map(Number);
  return hours === undefined || minutes === undefined
    ? Number.NaN
    : hours * 60 + minutes;
};

const daysOf = (value: Value) =>
  (Array.isArray(value) ? value.join(",") : (textOf(value) ?? String(value)))
    .split(",")
    .map(Number)
    .filter((number) => number >= 1 && number <= 7);

const readSpans = (value: Value) =>
  listOf(value).flatMap((item): Span[] => {
    const entry = fieldsOf(item);
    const from = minutesOf(entry.fromTime);
    const until = minutesOf(entry.toTime);
    if (Number.isNaN(from) || Number.isNaN(until)) {
      return [];
    }
    // Midnight as the closing time means the end of that day.
    const to = until === 0 ? day : until;
    return daysOf(entry.days).map((number) => ({
      end: (number - 1) * day + to,
      start: (number - 1) * day + from,
    }));
  });

const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const weekMinute = (time: number, zone: string) => {
  const parts = new Map(
    new Intl.DateTimeFormat("en-US", {
      hour: "2-digit",
      hourCycle: "h23",
      minute: "2-digit",
      timeZone: zone,
      weekday: "short",
    })
      .formatToParts(time)
      .map(({ type, value }) => [type, value])
  );
  return (
    weekdays.indexOf(parts.get("weekday") ?? "Mon") * day +
    Number(parts.get("hour")) * 60 +
    Number(parts.get("minute"))
  );
};

const validZone = (zone: string | undefined) => {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: zone ?? "UTC",
    }).resolvedOptions().timeZone;
  } catch {
    return "UTC";
  }
};

/** Weekly opening hours in the time zone of the shop. */
export const createHours = (value: Value) => {
  const source = fieldsOf(value);
  const zone = validZone(textOf(source.timezone));
  // An account without hours never closes.
  const always = !Array.isArray(source.businessHours);
  const spans = readSpans(source.businessHours);
  const now = (time: number) => weekMinute(time, zone);
  const isOpen = (time = Date.now()) => {
    const current = now(time);
    return (
      always ||
      spans.some(({ end, start }) => current >= start && current < end)
    );
  };
  const nextEdge = (time: number, wantOpen: boolean) => {
    const start = Math.floor(time / minute) * minute;
    const current = now(start);
    const ahead = spans
      .map((span) => (wantOpen ? span.start : span.end))
      .map((edge) => (edge - current + week) % week || week)
      .toSorted((one, other) => one - other)
      .map((minutes) => start + minutes * minute)
      .find((edge) => isOpen(edge) === wantOpen);
    return ahead;
  };
  return {
    isOpen,
    nextClosing: (time = Date.now()) =>
      isOpen(time) && !always ? nextEdge(time, false) : undefined,
    nextOpening: (time = Date.now()) =>
      isOpen(time) ? undefined : nextEdge(time, true),
    zone,
  };
};
export type Hours = ReturnType<typeof createHours>;
export const nextChange = (hours: Hours, time = Date.now()) =>
  [hours.nextClosing(time), hours.nextOpening(time)].find(isPresent);
