import { readStorage, writeStorage } from "@ownside/core/storage";
import { parseValue } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

const levels = ["none", "error", "warn", "info", "debug", "trace"] as const;
export type LogLevel = (typeof levels)[number];
export const isLogLevel = (value: Value): value is LogLevel =>
  levels.some((level) => level === value);
type Detail = Fields | Error;

const keyOf = (envId: string) => `_hp5_logger.${envId}`;
/** The level that an earlier `setLogLevel` call chose for this tab. */
export const storedLevel = (envId: string) => {
  const level = parseValue(readStorage("sessionStorage", keyOf(envId)));
  return isLogLevel(level) ? level : undefined;
};

/** Writes messages to the console up to the selected level. It starts silent. */
export class Logger {
  #level: LogLevel = "none";
  setLevel(level: LogLevel, envId?: string) {
    this.#level = level;
    if (envId) {
      writeStorage("sessionStorage", keyOf(envId), JSON.stringify(level));
    }
  }
  error(message: string, detail?: Detail) {
    this.#log("error", message, detail);
  }
  warn(message: string, detail?: Detail) {
    this.#log("warn", message, detail);
  }
  info(message: string, detail?: Detail) {
    this.#log("info", message, detail);
  }
  debug(message: string, detail?: Detail) {
    this.#log("debug", message, detail);
  }
  trace(message: string, detail?: Detail) {
    this.#log("trace", message, detail);
  }
  #log(level: LogLevel, message: string, detail?: Detail) {
    if (levels.indexOf(level) <= levels.indexOf(this.#level)) {
      console.log(message, detail ?? "");
    }
  }
}
