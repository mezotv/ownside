import { every, later } from "@ownside/core/client";
import type { Value } from "@ownside/core/values";

import { readAgents } from "./config.js";
import type { Account } from "./config.js";
import { createHours, nextChange } from "./hours.js";
import type { Http } from "./http.js";

const minute = 60_000;

export type State =
  | "offline"
  | "online"
  | "no_agents_available"
  | "outside_business_hours";

interface Options {
  account: Account;
  http: Http;
  onChange: () => void;
  signal: AbortSignal;
}

/** Decide whether someone can answer, from the opening hours and the agents. */
export const createAvailability = (options: Options) => {
  const { account, http, onChange, signal } = options;
  let hours = createHours(account.hours);
  let { agents } = account;
  let cancelEdge: (() => void) | undefined;
  let previous: State | undefined;
  const state = (): State => {
    if (account.preferences.liveChat === "offline") {
      return "offline";
    }
    if (!hours.isOpen()) {
      return "outside_business_hours";
    }
    return account.preferences.liveChat ===
      "always-live-during-business-hours" || agents.available
      ? "online"
      : "no_agents_available";
  };
  const check = () => {
    const next = state();
    if (next !== previous) {
      previous = next;
      onChange();
    }
  };
  const watchEdge = () => {
    cancelEdge?.();
    const edge = nextChange(hours);
    if (edge !== undefined) {
      cancelEdge = later(signal, edge - Date.now() + 50, () => {
        check();
        watchEdge();
      });
    }
  };
  const setAgents = (value: Value) => {
    agents = readAgents(value);
    check();
  };
  const refresh = async () => {
    const answer = await http.send({
      url: `${account.apiUrl}/applications/${account.appKey}/agents`,
    });
    if (answer.ok && !signal.aborted) {
      setAgents(answer.value);
    }
  };
  previous = state();
  watchEdge();
  every(signal, minute, () => {
    check();
    void refresh();
  });
  return {
    get agents() {
      return agents.people;
    },
    check,
    get hours() {
      return hours;
    },
    get online() {
      return state() === "online";
    },
    refresh,
    setAgents,
    setHours(value: Value) {
      hours = createHours(value);
      check();
      watchEdge();
    },
    get state() {
      return state();
    },
  };
};
export type Availability = ReturnType<typeof createAvailability>;
