import { fieldsOf, numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { solveMint } from "./mint.js";
import { clockText, loadSettings } from "./settings-api.js";
import { readStamp, writeStamp } from "./stamps.js";

interface Ticket {
  token: string;
  refreshAfter: number;
}

/** Tickets that prove a visitor did some work before sending. */
export const createTickets = (websiteId: string, signal: AbortSignal) => {
  const tickets = new Map<string, Ticket>();
  const pending = new Map<string, Promise<string | undefined>>();
  const path = ["ticket", websiteId, "session"];

  const request = async (
    kind: "session" | "socket",
    id: string,
    extra: Fields = {}
  ) => {
    const target = `${kind}/${encodeURIComponent(id)}`;
    const challenge = await loadSettings(
      `${target}/challenge/`,
      signal,
      clockText(6),
      extra
    );
    const mint = fieldsOf(challenge.mint);
    const solution =
      mint.version === 1 ? await solveMint(mint.vector, signal) : undefined;
    return loadSettings(`${target}/ticket/`, signal, "", {
      ...extra,
      mint_cost: solution?.duration,
      mint_proof: solution?.proof,
      mint_signature: mint.signature,
    });
  };

  const refresh = async (session: string) => {
    const started = Date.now();
    try {
      const reply = await request("session", session);
      const token = textOf(reply.token);
      if (token) {
        const refreshAfter =
          started + Math.floor(0.75 * (numberOf(reply.duration) ?? 0));
        tickets.set(session, { refreshAfter, token });
        writeStamp(token, ...path, "token");
        writeStamp(String(refreshAfter), ...path, "expire");
        writeStamp(session, ...path, "session");
      }
    } catch {
      // The service decides whether it accepts a message without a ticket.
    }
    return tickets.get(session)?.token;
  };

  return {
    async session(id: string) {
      if (!tickets.has(id) && readStamp(...path, "session") === id) {
        const token = readStamp(...path, "token");
        const refreshAfter = Number(readStamp(...path, "expire"));
        if (token && refreshAfter) {
          tickets.set(id, { refreshAfter, token });
        }
      }
      const known = tickets.get(id);
      if (known && known.refreshAfter > Date.now()) {
        return known.token;
      }
      const active = pending.get(id) ?? refresh(id);
      pending.set(id, active);
      const token = await active;
      pending.delete(id);
      return token;
    },
    async socket(id: string) {
      // Without a ticket the service refuses the session, and the run ends.
      const reply = await request("socket", id, {
        website_id: websiteId,
      }).catch(() => null);
      return textOf(reply?.token);
    },
  };
};

export type Tickets = ReturnType<typeof createTickets>;
