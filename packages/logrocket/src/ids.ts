import { randomId } from "@ownside/core/crypto";

const recordingVersion = 6;
const hex = (value: number, length: number) =>
  value.toString(16).padStart(length, "0");

/** A recording ID that starts with its creation time, so recordings sort by age. */
export const createRecordingID = (now = Date.now()) => {
  const time = hex(now, 12);
  // Only the version differs from a random UUID after the time.
  const random = randomId().slice(15);
  return `${recordingVersion}-${time.slice(0, 8)}-${time.slice(8)}-7${random}`;
};
export const createTabID = () => randomId();

/** The creation time inside a recording ID. */
export const recordingTime = (recordingID: string) => {
  const [version, high = "", low = ""] = recordingID.split("-");
  return Number(version) >= recordingVersion
    ? Number.parseInt(`${high}${low}`, 16)
    : undefined;
};

/** Sample recordings by ID, so every page of a recording gets the same answer. */
export const isSampled = (id: string, rate: number) => {
  if (rate <= 0) {
    return false;
  }
  const digits = id.replaceAll(/[^\da-f]/gu, "");
  const number = Number.parseInt(digits, 16) || 0;
  return number % 10_000 <= Math.floor(10_000 * rate);
};
