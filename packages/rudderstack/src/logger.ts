import type { Value } from "./values.js";

const levels = ["LOG", "INFO", "DEBUG", "WARN", "ERROR", "NONE"] as const;
export type LogLevel = (typeof levels)[number];
export const isLogLevel = (value: Value): value is LogLevel =>
  levels.some((level) => level === value);
type Detail = Error | Value;

/** Console output in the format of the vendor. The default shows errors only. */
export class Logger {
  #least: number = levels.indexOf("ERROR");
  scope = "";

  setMinLogLevel = (level: LogLevel) => {
    this.#least = Math.max(levels.indexOf(level), 0);
  };
  debug = (text: string, ...details: Detail[]) =>
    this.#write("DEBUG", text, details);
  error = (text: string, ...details: Detail[]) =>
    this.#write("ERROR", text, details);
  info = (text: string, ...details: Detail[]) =>
    this.#write("INFO", text, details);
  log = (text: string, ...details: Detail[]) =>
    this.#write("LOG", text, details);
  warn = (text: string, ...details: Detail[]) =>
    this.#write("WARN", text, details);

  /** A logger for one destination. It keeps the current level. */
  scoped(scope: string) {
    const logger = new Logger();
    logger.scope = scope;
    logger.#least = this.#least;
    return logger;
  }

  #write(level: Exclude<LogLevel, "NONE">, text: string, details: Detail[]) {
    if (this.#least > levels.indexOf(level)) {
      return;
    }
    const scope = this.scope ? ` - ${this.scope}` : "";
    const method = {
      DEBUG: console.debug,
      ERROR: console.error,
      INFO: console.info,
      LOG: console.log,
      WARN: console.warn,
    }[level];
    method(
      `%c RS SDK${scope} %c ${text.trim()}`,
      "font-weight: bold; background: black; color: white;",
      "font-weight: normal;",
      ...details
    );
  }
}

export type LogMethods = Pick<
  Logger,
  "debug" | "error" | "info" | "log" | "setMinLogLevel" | "warn"
>;
export type ErrorReport = (
  context: string,
  message: string,
  error?: Error,
  category?: "integrations" | "sdk"
) => void;
export const errorOf = <Reason>(reason: Reason) =>
  reason instanceof Error ? reason : new Error(String(reason));
