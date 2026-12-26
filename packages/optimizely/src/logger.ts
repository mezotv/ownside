import type { Value } from "@ownside/core/values";

const levels = ["OFF", "ERROR", "WARN", "INFO", "DEBUG"];

/** Console messages, off until a page or the `optimizely_log` parameter asks. */
export const createLogger = () => {
  let level = 0;
  let match = "";
  const print =
    (threshold: number, write: (...parts: (Value | Error)[]) => void) =>
    (message: string, ...details: (Value | Error)[]) => {
      const line = `[OPTIMIZELY] ${message}`;
      if (threshold <= level && line.includes(match)) {
        write(line, ...details);
      }
    };
  return {
    configure(name: string, filter = "") {
      level = Math.max(0, levels.indexOf(name.toUpperCase()));
      match = filter;
    },
    debug: print(4, (...parts) => console.debug(...parts)),
    error: print(1, (...parts) => console.error(...parts)),
    info: print(3, (...parts) => console.info(...parts)),
    warn: print(2, (...parts) => console.warn(...parts)),
  };
};
export type Logger = ReturnType<typeof createLogger>;
