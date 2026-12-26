import type { Value } from "@ownside/core/values";

type Detail = Value | Error;

/** Console output. Only critical messages appear without the `debug` option. */
export const createLogger = (debug: () => boolean, area?: string) => {
  const label = (message: string) => (area ? `[${area}] ${message}` : message);
  return {
    critical(message: string, ...details: Detail[]) {
      console.error("Mixpanel error:", label(message), ...details);
    },
    error(message: string, ...details: Detail[]) {
      if (debug()) {
        console.error("Mixpanel error:", label(message), ...details);
      }
    },
    log(message: string, ...details: Detail[]) {
      if (debug()) {
        console.log(label(message), ...details);
      }
    },
    warn(message: string, ...details: Detail[]) {
      if (debug()) {
        console.warn("Mixpanel warning:", label(message), ...details);
      }
    },
  };
};
export type Logger = ReturnType<typeof createLogger>;
