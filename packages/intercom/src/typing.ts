import { later } from "@ownside/core/client";
import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { idOf, isOwn, partsOf, secondsOf } from "./data.js";
import type { Services } from "./services.js";

/** How long a person, a bot, and a bot that is about to open a chat may take. */
const patience = { bot: 60_000, opener: 15_000, person: 10_000 };
const slowAfter = 10_000;
const plainStates = new Set([
  "thinking",
  "searching",
  "planning",
  "finalising",
]);
const states = new Set([
  ...plainStates,
  "reading_uploads",
  "looking_up_details",
  "processing_request",
]);

export interface TypingHandlers {
  /** Show who writes and what they do. Null hides it. */
  show: (conversation: string, name: string | null, text?: string) => void;
}

/** What a person or a bot of the workspace is doing right now. */
export const createTyping = (
  { data, labels, metrics, signal }: Services,
  { show }: TypingHandlers
) => {
  const texts = new Map<string, string | undefined>();
  const told = new Set<string>();
  let stop: (() => void) | undefined;

  const detailed = () => data.features.fin_thinking_states === true;
  const tell = (id: string, status: string, reason: string) => {
    const key = `${id}:${reason}`;
    if (told.has(key)) {
      return;
    }
    told.add(key);
    metrics.add(
      [
        reason === "shown" ? "shown" : "fell_back",
        "fin_thinking_state",
        "messenger",
        "in_conversation",
      ],
      { conversation_id: id, loading_status: status, reason }
    );
  };
  const report = (id: string, status: string, text: string | undefined) => {
    if (text) {
      tell(id, status, "shown");
      return;
    }
    if (texts.get(id)) {
      tell(id, status, "after_status");
    }
    if (!states.has(status)) {
      tell(id, status, "unknown_status");
    } else if (status !== "thinking") {
      tell(id, status, "missing_text");
    }
  };
  /** A bot only thinks about something that the visitor wrote. */
  const answering = (id: string, admin: string) => {
    const parts = partsOf(data.conversations.get(id) ?? {});
    const asked = parts.findLastIndex(isOwn);
    return (
      asked !== -1 &&
      !parts
        .slice(asked + 1)
        .some(({ author }) => idOf(fieldsOf(author).id) === admin)
    );
  };
  const finish = (id: string) => {
    stop?.();
    stop = undefined;
    texts.delete(id);
    show(id, null);
  };
  const draw = (event: Fields, id: string) => {
    const name = textOf(event.adminName) ?? "";
    const text =
      event.hasAI === true && detailed()
        ? textOf(event.loadingStatusText)
        : undefined;
    const since = secondsOf(event.typingAt) ?? Date.now();
    const bot = event.openerPending ? patience.opener : patience.bot;
    const total = event.isBot === true ? bot : patience.person;
    const left = since + total - Date.now();
    stop?.();
    if (left <= 0) {
      finish(id);
      return;
    }
    show(id, name, text);
    const end = later(signal, left, () => finish(id));
    const slow =
      event.isBot === true && !text
        ? later(signal, slowAfter, () => show(id, name, labels.stillWorking))
        : undefined;
    stop = () => {
      end();
      slow?.();
    };
  };

  return {
    /** A new part answers what the visitor waited for. */
    finish,
    receive(event: Fields) {
      const id = idOf(event.conversationId);
      const status = textOf(event.loadingStatus);
      if (event.writingFirstMessage || !id) {
        return;
      }
      if (status && !detailed() && !plainStates.has(status)) {
        return;
      }
      const text = textOf(event.loadingStatusText);
      if (status && detailed()) {
        report(id, status, text);
      }
      texts.set(id, text);
      if (event.isBot === true && !answering(id, idOf(event.adminId))) {
        return;
      }
      draw(event, id);
    },
  };
};
