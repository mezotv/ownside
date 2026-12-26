import { writeStorage } from "@ownside/core/storage";

import type { Engine } from "./engine.js";

const decisionKey = (token: string) => `ph_${token}_decision`;

/** Tell the other tabs of this project what the visitor decided. Nothing stays stored. */
export const announceDecision = (
  { config, persistence }: Engine,
  granted: boolean
) => {
  persistence.flush();
  const key = decisionKey(config.token);
  writeStorage("localStorage", key, granted ? "granted" : "denied");
  writeStorage("localStorage", key, null);
};

/** Listen for decisions in other tabs, and find one that a restored page has missed. */
export const followDecisions = (
  engine: Engine,
  follow: (granted: boolean) => void
) => {
  const { config, signal } = engine;
  window.addEventListener(
    "storage",
    ({ key, newValue }) => {
      if (key === decisionKey(config.token) && newValue) {
        follow(newValue === "granted");
      }
    },
    { signal }
  );
  window.addEventListener(
    "pageshow",
    ({ persisted }) => {
      const missed =
        engine.consent.status === "denied" && engine.persistence.isErased;
      if (persisted && missed) {
        follow(false);
      }
    },
    { signal }
  );
};
