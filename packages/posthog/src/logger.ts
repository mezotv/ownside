import { readStorage } from "@ownside/core/storage";

type Detail = string | number | boolean | object | null | undefined;

/** Console output appears only in debug mode, except for the warnings a developer must see. */
export const createLogger = (isDebug: () => boolean) => {
  const write = (level: "error" | "log" | "warn", details: Detail[]) => {
    if (isDebug()) {
      console[level]("[PostHog]", ...details);
    }
  };
  return {
    error: (...details: Detail[]) => write("error", details),
    info: (...details: Detail[]) => write("log", details),
    /** Report a mistake in the page even when debug mode is off. */
    problem(...details: Detail[]) {
      console.warn("[PostHog]", ...details);
    },
    warn: (...details: Detail[]) => write("warn", details),
  };
};
export type Logger = ReturnType<typeof createLogger>;

export const debugRequested = () =>
  readStorage("localStorage", "ph_debug") === "true" ||
  location.search.includes("__posthog_debug=true");
