export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** The current time in whole seconds. */
export const nowSeconds = () => Math.round(Date.now() / SECOND);
/** Insider rounds the start to whole seconds before it adds a duration. */
export const inFuture = (duration: number) =>
  Math.round((nowSeconds() + duration / SECOND) * SECOND);
export const inDays = (days: number) => inFuture(days * DAY);
/** The date in UTC with the time of the visitor. Insider's collector expects this mix. */
export const localDateAndTime = () => {
  const now = new Date();
  return `${now.toISOString().slice(0, 10)} ${now.toLocaleTimeString([], { hour12: false })}`;
};
/** For example "2026-05-14 09:30:00". */
export const dateAndTime = () =>
  new Date().toISOString().slice(0, 19).replace("T", " ");
