import { isText } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { AnalyticsEvent } from "./types.js";

type Log = (message: string, details?: AnalyticsEvent | Fields) => void;
const longest = 255;

export const createLog =
  (enabled: boolean): Log =>
  (message, details) => {
    if (enabled) {
      console.log(`[Vercel Web Analytics] ${message}`, details ?? "");
    }
  };

/** Warn about text that Vercel would refuse. Returns true if the name or ID itself is too long. */
export const tooLong = (log: Log, name: string, data: Fields = {}) => {
  for (const [key, value] of Object.entries(data)) {
    if (key.length > longest || (isText(value) && value.length > longest)) {
      log(`Property "${key}" is longer than ${longest} characters`);
    }
  }
  if (name.length > longest) {
    log(`"${name}" is longer than ${longest} characters`);
    return true;
  }
  return false;
};
