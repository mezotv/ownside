import { quietly } from "@ownside/core/async";
import { parseFields } from "@ownside/core/values";

import { readDays } from "./embed-check.js";
import type { EmbedDays } from "./embed-check.js";
import { request } from "./page-request.js";

/** The days that an account accepts for each of its dates. */
export const createDayRules = (
  endpoint: string,
  redraw: () => void,
  signal: AbortSignal
) => {
  /** Nothing means that HubSpot has no rules. */
  const rules = new Map<string, EmbedDays | null>();
  const ask = async (name: string) => {
    const { status, text } = await request({
      headers: { Accept: "application/json" },
      method: "GET",
      signal,
      url: `${endpoint}/${name}`,
    });
    const data = status >= 200 && status < 300 ? parseFields(text) : undefined;
    rules.set(name, data ? readDays(data) : null);
    redraw();
  };
  return {
    load(names: readonly string[]) {
      for (const name of names) {
        if (name.includes("/")) {
          void quietly(ask(name));
        }
      }
    },
    of: (name: string) => rules.get(name),
  };
};
