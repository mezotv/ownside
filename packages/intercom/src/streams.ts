import { later } from "@ownside/core/client";
import { fieldsOf, isPresent, numberOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { idOf, partsOf } from "./data.js";
import type { Services } from "./services.js";

/** A sequence number that says the answer is complete. */
const lastIndex = 10_000;
const patience = 10_000;

interface Stream {
  cancel: () => void;
  conversation: string;
  ended: boolean;
  index: number;
  part: Fields;
}

/** Answers that arrive piece by piece, until the finished message replaces them. */
export const createStreams = ({
  data,
  signal,
}: Pick<Services, "data" | "signal">) => {
  const streams = new Map<string, Stream>();
  const finish = (stream: Stream) => {
    stream.cancel();
    stream.ended = true;
  };

  return {
    /** Take one piece. The answer is true when the text on the page changed. */
    add(event: Fields) {
      const bot = fieldsOf(fieldsOf(data.open.active_bot).participant);
      const id = idOf(event.clientAssignedUuid);
      const index = numberOf(event.tokenSequenceIndex) ?? lastIndex;
      const conversation = idOf(event.conversationId);
      if (!bot.id || !id || !conversation) {
        return false;
      }
      const known = streams.get(id);
      if (known && (known.ended || index <= known.index)) {
        return false;
      }
      if (known && index === lastIndex) {
        finish(known);
        return false;
      }
      known?.cancel();
      const stream: Stream = {
        cancel: later(signal, patience, () => finish(stream)),
        conversation,
        ended: index === lastIndex,
        index,
        part: {
          author: { ...bot, is_bot: true, type: "admin" },
          blocks: event.blocks,
          client_assigned_uuid: id,
          created_at: event.createdAt,
          id,
          part_type: event.partType,
        },
      };
      streams.set(id, stream);
      return true;
    },
    clear() {
      for (const stream of streams.values()) {
        stream.cancel();
      }
      streams.clear();
    },
    /** Unfinished answers in a conversation. */
    parts(conversation: string) {
      const stored = new Set(
        partsOf(data.conversations.get(conversation) ?? {})
          .map((part) => part.client_assigned_uuid)
          .filter(isPresent)
          .map(idOf)
      );
      for (const [id, stream] of streams) {
        if (stored.has(id)) {
          stream.cancel();
          streams.delete(id);
        }
      }
      return [...streams.values()]
        .filter((stream) => stream.conversation === conversation)
        .map(({ part }) => part);
    },
  };
};
