const days = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];
const minutes = (time = "") => {
  const parts = time.split(":");
  if (parts.length !== 2) {
    throw new Error(`Invalid time string ${time}`);
  }
  const [hours, rest] = parts.map(Number);
  return 60 * Number(hours) + Number(rest);
};

/** Compare a local time with `09:00_17:00_monday,tuesday`. */
export const matchesSchedule = (schedule: string, now: Date) => {
  const parts = schedule.split("_");
  if (parts.length !== 3) {
    throw new Error(`Invalid time and day string ${schedule}`);
  }
  const [start, stop, list = ""] = parts;
  const current = now.getHours() * 60 + now.getMinutes();
  return (
    current >= minutes(start) &&
    current <= minutes(stop) &&
    list.split(",").includes(days[now.getDay()] ?? "")
  );
};

const pad = (value: number) => String(value).padStart(2, "0");
/** The local time with its offset, as the prediction service expects it. */
export const localTimestamp = (now: Date) => {
  const offset = -now.getTimezoneOffset();
  const size = Math.abs(offset);
  const date = [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())];
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map(pad);
  const zone = `${pad(Math.floor(size / 60))}:${pad(size % 60)}`;
  return `${date.join("-")}T${time.join(":")}${offset >= 0 ? "+" : "-"}${zone}`;
};
