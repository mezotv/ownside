import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";

import type { Api } from "./api.js";

const batchDelay = 500;
const spacing = 50;
interface Origin {
  conversation: string | undefined;
  token: string | undefined;
}
interface Report {
  body: Fields;
  token: string;
}

/** Tell the account what the page and the visitor did. Equal reports are sent once. */
export const createReports = (
  api: () => Api,
  origin: () => Origin,
  signal: AbortSignal
) => {
  const waiting = new Map<string, Report>();
  const flush = () => {
    const batch = [...waiting.values()];
    waiting.clear();
    for (const [index, { body, token }] of batch.entries()) {
      later(signal, index * spacing, () => {
        void api().post("/interface_event", body, {
          access: token,
          lasting: true,
        });
      });
    }
  };
  return {
    add(type: string, data: Fields) {
      const { conversation, token } = origin();
      if (!token || !conversation) {
        return;
      }
      if (!waiting.size) {
        later(signal, batchDelay, flush);
      }
      const body: Fields = {
        data,
        event_type: type,
        front_chat_conversation_id: conversation,
      };
      waiting.set(JSON.stringify(body), { body, token });
    },
  };
};
export type Reports = ReturnType<typeof createReports>;
