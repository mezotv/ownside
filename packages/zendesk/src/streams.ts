import { later } from "@ownside/core/client";
import { fieldsOf, numberOf, parseFields, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Core } from "./core.js";

const silence = 120_000;
const grace = 30_000;
const trusted = /^(?:[\w-]+\.)*zendesk(?:-staging|-dev)?\.com$/u;

/** An answer that the service is still writing. */
export interface LiveAnswer {
  id: string;
  conversationId: string;
  name: string;
  avatar?: string | undefined;
  /** What the assistant says about its work before it answers. */
  thought: string;
  text: string;
  received: number;
  done: boolean;
}
interface Chunk {
  kind: string;
  content: string;
}

/** Read answers piece by piece while the service writes them. */
export const createStreams = (core: Core) => {
  const live = new Map<string, LiveAnswer>();
  const stops = new Map<string, () => void>();

  const end = (id: string) => {
    stops.get(id)?.();
    stops.delete(id);
  };
  const remove = (id: string) => {
    end(id);
    if (live.delete(id)) {
      core.changed();
    }
  };
  const apply = (answer: LiveAnswer, { content, kind }: Chunk) => {
    switch (kind) {
      case "thinking.start": {
        answer.thought = "";
        break;
      }
      case "thinking.delta": {
        answer.thought += content;
        break;
      }
      case "response.delta": {
        answer.text += content;
        break;
      }
      case "status": {
        answer.done = content === "complete";
        break;
      }
      default: {
        break;
      }
    }
  };
  const listen = (answer: LiveAnswer, address: string, token: string) => {
    const url = new URL(address);
    url.searchParams.set("token", token);
    const source = new EventSource(url, { withCredentials: true });
    const waiting = new Map<number, Chunk>();
    let next: number | undefined;
    let cancel: (() => void) | undefined;
    const wait = (delay: number) => {
      cancel?.();
      cancel = later(core.visit(), delay, () => remove(answer.id));
    };
    stops.set(answer.id, () => {
      source.close();
      cancel?.();
    });
    wait(silence);
    source.addEventListener("chunk", ({ data }: MessageEvent<string>) => {
      const { content, seq, type } = parseFields(data) ?? {};
      const position = numberOf(seq) ?? 0;
      next ??= position;
      waiting.set(position, {
        content: textOf(content) ?? "",
        kind: textOf(type) ?? "",
      });
      wait(silence);
      // Pieces can arrive out of order.
      for (
        let chunk = waiting.get(next);
        chunk;
        next += 1, chunk = waiting.get(next)
      ) {
        waiting.delete(next);
        apply(answer, chunk);
      }
      if (answer.done) {
        source.close();
        wait(grace);
      }
      core.changed();
    });
    source.addEventListener("message_rejected", () => remove(answer.id));
  };
  return {
    clear() {
      for (const id of stops.keys()) {
        end(id);
      }
      live.clear();
    },
    /** The complete message arrived. */
    finish: (id: string) => {
      end(id);
      live.delete(id);
    },
    of: (conversationId: string) =>
      [...live.values()].filter(
        (answer) => answer.conversationId === conversationId
      ),
    start(event: Fields) {
      const id = textOf(event.streamId);
      const token = textOf(event.streamToken);
      const address = textOf(event.sseUrl) ?? "";
      const conversationId = textOf(fieldsOf(event.conversation)._id);
      if (!id || !token || !conversationId || live.has(id)) {
        return;
      }
      const url = URL.canParse(address) ? new URL(address) : undefined;
      if (url?.protocol !== "https:" || !trusted.test(url.hostname)) {
        core.note("Zendesk sent a stream address outside of its own domains.");
        return;
      }
      const { avatarUrl, displayName } = fieldsOf(event.author);
      const answer: LiveAnswer = {
        avatar: textOf(avatarUrl),
        conversationId,
        done: false,
        id,
        name: textOf(displayName) ?? "",
        received: Date.now() / 1000,
        text: "",
        thought: "",
      };
      live.set(id, answer);
      listen(answer, address, token);
      core.changed();
    },
  };
};
export type Streams = ReturnType<typeof createStreams>;
