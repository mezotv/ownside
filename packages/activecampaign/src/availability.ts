import type { Hours, Settings } from "./resources.js";

const days = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];
const groups = new Map([
  ["everyday", days],
  ["weekdays", days.slice(1, 6)],
  ["weekends", ["saturday", "sunday"]],
]);

const clock = (now: Date, timeZone: string) => {
  const options: Intl.DateTimeFormatOptions = {
    hour: "2-digit",
    hourCycle: "h23",
    minute: "2-digit",
    weekday: "long",
  };
  try {
    return new Intl.DateTimeFormat("en-US", { ...options, timeZone });
  } catch {
    return new Intl.DateTimeFormat("en-US", options);
  }
};

const isWithin = (hours: readonly Hours[], timezone: string, now: Date) => {
  const parts = new Map(
    clock(now, timezone)
      .formatToParts(now)
      .map(({ type, value }) => [type, value])
  );
  const today = parts.get("weekday")?.toLowerCase() ?? "";
  const time = `${parts.get("hour")}:${parts.get("minute")}`;
  return hours.some(
    ({ day, end, start }) =>
      (groups.get(day) ?? [day]).includes(today) && time >= start && time < end
  );
};

/** Decide whether to show the chat, and whether to mark it as offline. */
export const readAvailability = (settings: Settings, now = new Date()) => {
  const { agentsOnline, enabled, hours, offlineIndicator, rule, timezone } =
    settings;
  const online =
    rule === "always_on" ||
    (rule === "online_agents" && agentsOnline > 0) ||
    (rule === "business_hours" && isWithin(hours, timezone, now));
  return {
    offline: !online && offlineIndicator,
    visible: enabled && (online || offlineIndicator),
  };
};
