import type { Item } from "./items.js";

type Level = "debug" | "error" | "info" | "log" | "warn";
type Write = (...values: Item[]) => void;
/** The logger of one extension or script. */
export type Logger = Record<Level, Write>;
export type SatelliteLogger = Logger;

const rocket = "\u{1F680}";
const remembered = 100;

const write = (level: Level, values: Item[]) => {
  console[level](rocket, ...values);
};

/** Write to the console, but only while someone is debugging the property. */
export const createLogger = () => {
  const told = new Set<string>();
  let enabled = false;
  const levels = (prefix: Item[]): Logger => {
    const at =
      (level: Level): Write =>
      (...values) => {
        if (enabled) {
          write(level, [...prefix, ...values]);
        }
      };
    return {
      debug: at("debug"),
      error: at("error"),
      info: at("info"),
      log: at("log"),
      warn: at("warn"),
    };
  };
  return {
    ...levels([]),
    /** Warn once about an old API, even when nobody is debugging. */
    deprecation(message: string) {
      if (enabled) {
        write("warn", [message]);
        return;
      }
      if (!told.has(message)) {
        told.add(message);
        const [oldest] = told;
        if (told.size > remembered && oldest !== undefined) {
          told.delete(oldest);
        }
        write("warn", [message]);
      }
    },
    get enabled() {
      return enabled;
    },
    set enabled(value: boolean) {
      if (!enabled && value) {
        told.clear();
      }
      enabled = value;
    },
    named: (name: string) => levels([`[${name}]`]),
  };
};
export type RootLogger = ReturnType<typeof createLogger>;
