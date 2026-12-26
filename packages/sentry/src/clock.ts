/** The current wall-clock time in seconds. */
export const wallSeconds = () => Date.now() / 1000;

/** A monotonic timestamp in seconds since the epoch. */
export const seconds = () =>
  (performance.timeOrigin + performance.now()) / 1000;

const drift = 300_000;
/** The page's time origin, corrected when the monotonic clock has drifted. */
export const timeOrigin = () => {
  const measured = Date.now() - performance.now();
  return Math.abs(performance.timeOrigin - measured) < drift
    ? performance.timeOrigin
    : measured;
};

export type TimeInput = number | Date | [number, number];
/** Accept seconds, milliseconds, dates and high-resolution pairs. */
export const toSeconds = (input: TimeInput | undefined) => {
  if (input === undefined) {
    return seconds();
  }
  if (Array.isArray(input)) {
    return input[0] + input[1] / 1e9;
  }
  const value = Number(input);
  return value > 9_999_999_999 ? value / 1000 : value;
};

export const hexId = () => {
  if ("randomUUID" in crypto) {
    return crypto.randomUUID().replaceAll("-", "");
  }
  // An insecure context has no randomUUID, but it can still draw random bytes.
  const bytes: Uint8Array = globalThis.crypto.getRandomValues(
    new Uint8Array(16)
  );
  bytes[6] = 0x40 + ((bytes[6] ?? 0) % 16);
  bytes[8] = 0x80 + ((bytes[8] ?? 0) % 64);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
};
export const spanId = () => hexId().slice(16);
