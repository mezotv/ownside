import type { Value } from "@ownside/core/values";

const levels = ["none", "error", "warn", "info", "debug", "trace"] as const;
export type LogLevel = (typeof levels)[number];
const longest = 1000;

interface Entry {
  details?: Value;
  level: LogLevel;
  message: string;
}
const known = (level: string) => levels.find((name) => name === level);

/** Keep messages, and print those that the page asked for. */
export const createLogger = () => {
  const entries: Entry[] = [];
  let shown: LogLevel | undefined;
  const print = ({ details, level, message }: Entry) => {
    if (
      !shown ||
      level === "none" ||
      levels.indexOf(level) > levels.indexOf(shown)
    ) {
      return;
    }
    const text = `WisePops - ${message}`;
    if (details) {
      console[level](text, details);
    } else {
      console[level](text);
    }
  };
  return {
    log(level: string, message: string, details?: Value) {
      const entry: Entry = { level: known(level) ?? "info", message };
      if (details !== undefined) {
        entry.details = details;
      }
      if (entries.length < longest) {
        entries.push(entry);
      }
      print(entry);
    },
    /** Print earlier messages as well, up to a level. */
    show(level = "info") {
      shown = known(level) ?? "info";
      for (const entry of entries) {
        print(entry);
      }
    },
  };
};

export type Logger = ReturnType<typeof createLogger>;
