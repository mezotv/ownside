import { fieldsOf, numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

const dayNames = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];
const dayLength = 86_400_000;

export type OfficeState =
  | "afterHours"
  | "beforeHours"
  | "duringHours"
  | "fallback";

/** The clock of the office, written as if it were UTC. */
const officeClock = (time: number, timeZone?: string) => {
  const parts = new Map<string, number>(
    new Intl.DateTimeFormat("en-US", {
      day: "numeric",
      hour: "numeric",
      hourCycle: "h23",
      minute: "numeric",
      month: "numeric",
      ...(timeZone && { timeZone }),
      year: "numeric",
    })
      .formatToParts(time)
      .map(({ type, value }) => [type, Number(value)])
  );
  const part = (name: string) => parts.get(name) ?? 0;
  return Date.UTC(
    part("year"),
    part("month") - 1,
    part("day"),
    part("hour"),
    part("minute")
  );
};
const clockOf = (hours: Fields, time: number) => {
  try {
    return officeClock(time, textOf(hours.timezone) ?? "");
  } catch {
    // The account may name a time zone that this browser does not know.
    return officeClock(time);
  }
};
const rangeOf = (hours: Fields, day: number) => {
  const about = fieldsOf(hours[dayNames[day] ?? ""]);
  return {
    isActive: about.active === true,
    max: numberOf(about.max) ?? 0,
    min: numberOf(about.min) ?? 0,
  };
};

/** Whether the office is open. Like the original, this ignores days off. */
export const officeState = (hours: Fields, time = Date.now()): OfficeState => {
  const clock = new Date(clockOf(hours, time));
  const { max, min } = rangeOf(hours, clock.getUTCDay());
  const hour = clock.getUTCHours();
  if (hour > max) {
    return "afterHours";
  }
  if (hour < min) {
    return "beforeHours";
  }
  return hour < max ? "duringHours" : "fallback";
};

/** Say when somebody is back, in the time of the visitor. */
export const officeLabel = (hours: Fields, time = Date.now()) => {
  const clock = clockOf(hours, time);
  const today = new Date(clock).getUTCDay();
  const state = officeState(hours, time);
  const ahead = [1, 2, 3, 4, 5, 6, 7].find(
    (days) => rangeOf(hours, (today + days) % 7).isActive
  );
  const isToday = state === "beforeHours" || state === "duringHours";
  const days = isToday ? 0 : (ahead ?? 1);
  const day = (today + days) % 7;
  const { max, min } = rangeOf(hours, day);
  const midnight = Math.floor(clock / dayLength) * dayLength;
  const local = (hour: number) =>
    new Date(time + midnight + days * dayLength + hour * 3_600_000 - clock);
  const format = new Intl.DateTimeFormat("en-US", { hour: "numeric" });
  const range = `${format.format(local(min))} - ${format.format(local(max))}`;
  if (state === "duringHours") {
    return `Usually online from ${range}`;
  }
  if (isToday) {
    return `Back online from ${range}`;
  }
  const name = dayNames[day] ?? "";
  const label =
    days === 1 ? "tomorrow" : `${name.charAt(0).toUpperCase()}${name.slice(1)}`;
  return `Back online ${label} from ${range}`;
};
