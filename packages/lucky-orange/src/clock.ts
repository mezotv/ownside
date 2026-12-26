import { quietly } from "@ownside/core/async";
import { every } from "@ownside/core/client";

import type { LuckyOrangeHosts } from "./hosts.js";
import type { Settings } from "./settings.js";

const interval = 60_000;
const tolerance = 120_000;

/** Ask the server for the time when the clock of this device is far off. */
export const keepTime = (
  signal: AbortSignal,
  hosts: LuckyOrangeHosts,
  settings: Settings
) => {
  const correct = async () => {
    const { localTime, serverTime } = settings.getTimeData();
    if (Math.abs(serverTime - localTime) < tolerance) {
      return;
    }
    const response = await quietly(
      fetch(`https://${hosts.ingestion}/server-time`, {
        referrerPolicy: "no-referrer",
        signal,
      })
    );
    if (response?.ok) {
      const text = await quietly(response.text());
      settings.updateServerTime(Math.trunc(Number(text)));
    }
  };
  void correct();
  every(signal, interval, correct);
};
