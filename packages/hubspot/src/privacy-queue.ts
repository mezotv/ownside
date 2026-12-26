import type { Privacy, PrivacyCommand } from "./privacy.js";
import { follow, takeAll, takeCommands } from "./queues.js";

const place = new Set(["setUseGeoLocation"]);
const facts = new Set([
  "setApiBaseUrl",
  "setCookiesToSubdomain",
  "setUseSecureCookies",
  "addCookieDomain",
  "addEnabledFeatureGates",
  "setBusinessUnitId",
  "setBannerSettings",
]);

const isChoice = (entry: PrivacyCommand) =>
  Array.isArray(entry) &&
  (entry[0] === "setHubSpotConsent" || entry[0] === "revokeCookieConsent");
/** Leave only the last choice, so that an outdated grant permits nothing. */
const dropOldChoices = (
  queue: PrivacyCommand[],
  outdated: Privacy["outdated"]
) => {
  const last = queue.findLastIndex(isChoice);
  const all = queue.splice(0);
  for (const [index, entry] of all.entries()) {
    if (
      index < last &&
      Array.isArray(entry) &&
      entry[0] === "setHubSpotConsent"
    ) {
      outdated(entry[1]);
    } else {
      queue.push(entry);
    }
  }
};

const attempt = (task: () => void) => {
  try {
    task();
  } catch {
    // A bad command must not keep the others from running.
  }
};

/**
 * Run the waiting commands. A choice that a listener makes meanwhile applies at once, in
 * place of the choices that still wait.
 */
const drain = (
  queue: PrivacyCommand[],
  run: (entry: PrivacyCommand) => void,
  outdated: Privacy["outdated"]
) => {
  const receive = (...entries: PrivacyCommand[]) => {
    for (const entry of entries) {
      if (isChoice(entry)) {
        const waiting = queue.splice(0);
        for (const older of waiting) {
          if (!isChoice(older)) {
            queue.splice(queue.length, 0, older);
          } else if (older[0] === "setHubSpotConsent") {
            outdated(older[1]);
          } else {
            outdated({});
          }
        }
        run(entry);
      } else {
        queue.splice(queue.length, 0, entry);
      }
    }
    return queue.length;
  };
  Object.defineProperty(queue, "push", {
    configurable: true,
    value: receive,
    writable: true,
  });
  takeAll(queue, run);
  Reflect.deleteProperty(queue, "push");
};

/** Run the waiting commands of the `_hsp` queue, and then choose the banner. */
export const runPrivacy = (
  privacy: Privacy,
  queue: PrivacyCommand[],
  signal: AbortSignal
) => {
  const run = (entry: PrivacyCommand) => {
    if (Array.isArray(entry)) {
      attempt(() => privacy.run(entry));
    }
  };
  const outdated: Privacy["outdated"] = (choice) =>
    attempt(() => privacy.outdated(choice));
  privacy.start(() => {
    takeCommands(queue, place, run);
    takeCommands(queue, facts, run);
    dropOldChoices(queue, outdated);
    drain(queue, run, outdated);
    follow(queue, run, signal);
  });
};
