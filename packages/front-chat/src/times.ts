import { day, hour, minute } from "./wire.js";

const year = 365 * day;
const month = 30 * day;

const relative = (elapsed: number, locale: string) => {
  const format = new Intl.RelativeTimeFormat(locale, { numeric: "always" });
  if (elapsed >= hour) {
    return format.format(-Math.floor(elapsed / hour), "hour");
  }
  return format.format(-Math.floor(elapsed / minute), "minute");
};

/** The time under a message. Recent times are relative, older ones are dates. */
export const messageTime = (time: number, locale: string, now: string) => {
  const elapsed = Math.abs(Date.now() - time);
  if (elapsed < minute) {
    return now;
  }
  if (elapsed <= day) {
    return relative(elapsed, locale);
  }
  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    month: "short",
    ...(elapsed >= year && { year: "numeric" }),
  }).format(time);
};

const units = [
  [year, "y"],
  [month, "m"],
  [7 * day, "w"],
  [day, "d"],
  [hour, "h"],
  [minute, "m"],
] as const;

/** The short age that the conversation list shows. */
export const compactAge = (time: number) => {
  const elapsed = Date.now() - time;
  const unit = units.find(([size]) => elapsed >= size);
  return unit ? `${Math.floor(elapsed / unit[0])}${unit[1]}` : "now";
};

/** How long ago something happened, or forever when it never did. */
export const since = (time: number | undefined) =>
  time === undefined ? Number.POSITIVE_INFINITY : Date.now() - time;
