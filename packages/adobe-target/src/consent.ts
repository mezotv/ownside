import type { Logger } from "./logger.js";

export type ConsentChoice = "in" | "out" | "pending";
/** Where a choice came from. The service's answer counts as `new`. */
export type ConsentSource = "default" | "initial" | "new";

export class DeclinedError extends Error {
  override name = "DeclinedError";
}

const declined = (preset: boolean) =>
  new DeclinedError(
    preset
      ? "No consent preferences have been set."
      : "The user declined consent."
  );

const messages = new Map<string, ["info" | "warn", string]>([
  [
    "in/initial",
    ["info", "Loaded user consent preferences. The user previously consented."],
  ],
  ["in/new", ["info", "User consented."]],
  [
    "out/default",
    [
      "warn",
      "User consent preferences not found. Default consent of out will be used.",
    ],
  ],
  [
    "out/initial",
    [
      "warn",
      "Loaded user consent preferences. The user previously declined consent.",
    ],
  ],
  ["out/new", ["warn", "User declined consent."]],
  [
    "pending/default",
    [
      "info",
      "User consent preferences not found. Default consent of pending will be used. Some commands may be delayed.",
    ],
  ],
]);

/** Hold work back until the visitor decides. */
export const createConsentState = (logger: Logger) => {
  let choice: ConsentChoice = "in";
  let preset = true;
  let waiting: ReturnType<typeof Promise.withResolvers<null>>[] = [];
  const settle = () => {
    const ready = waiting;
    waiting = [];
    for (const { reject, resolve } of ready) {
      if (choice === "in") {
        resolve(null);
      } else {
        reject(declined(false));
      }
    }
  };
  const answer = () =>
    choice === "in" ? Promise.resolve(null) : Promise.reject(declined(preset));
  return {
    get allowed() {
      return choice === "in";
    },
    get declined() {
      return choice === "out" && !preset;
    },
    /** Resolve with consent, reject without it and wait while it is undecided. */
    granted() {
      if (choice !== "pending") {
        return answer();
      }
      const wait = Promise.withResolvers<null>();
      waiting.push(wait);
      return wait.promise;
    },
    /** Like `granted`, for work that is not worth waiting for. */
    grantedNow: () =>
      choice === "pending"
        ? Promise.reject(new Error("Consent is pending."))
        : answer(),
    get pending() {
      return choice === "pending";
    },
    set(value: string | undefined, source: ConsentSource) {
      if (value !== "in" && value !== "out" && value !== "pending") {
        logger.warn(`Unknown consent value: ${value}`);
        return;
      }
      const repeated = source === "new" && value === choice && !preset;
      const notice = messages.get(`${value}/${source}`);
      if (notice && !repeated) {
        logger[notice[0]](notice[1]);
      }
      choice = value;
      preset = source === "default";
      if (!preset && value !== "pending") {
        settle();
      }
    },
    /** Wait for the service to confirm a choice that was just made. */
    suspend() {
      choice = "pending";
    },
  };
};
export type ConsentState = ReturnType<typeof createConsentState>;
