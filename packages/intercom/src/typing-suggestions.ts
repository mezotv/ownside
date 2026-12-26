import { later } from "@ownside/core/client";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { idOf, rowsOf } from "./data.js";
import type { Services } from "./services.js";

const interval = 1000;
const limit = 3;
const quietTime = 30 * 86_400_000;
const priority = 2;
/** ID of the part that shows the suggestions, and of its own button. */
export const typedPart = "typing-suggestions";
export const dismissReply = "dismiss";

export interface TypedChoice {
  offer: Fields;
  query: string;
  suggestion: Fields;
}
export interface TypingSuggestionHandlers {
  /** The open conversation, or "new". */
  conversation: () => string | undefined;
  draw: () => void;
}

/** Answers that the service suggests while the visitor writes. */
export const createTypingSuggestions = (
  { data, labels, metrics, session, signal }: Services,
  { conversation, draw }: TypingSuggestionHandlers
) => {
  const key = `intercom.${session.appId}-composer-suggestions-disabled-at`;
  let query = "";
  let asked = "";
  let offer: Fields | undefined;
  let viewed = false;
  let loading = false;
  let waiting: (() => void) | undefined;

  const enabled = () => {
    const id = conversation();
    const { composer_state: state } =
      id === "new" ? data.open : (data.conversations.get(id ?? "") ?? {});
    const hiddenAt = Number(readStorage("localStorage", key));
    return (
      id !== undefined &&
      fieldsOf(state).self_serve_suggestions_enabled === true &&
      !(hiddenAt && Date.now() - hiddenAt < quietTime)
    );
  };
  const clear = () => {
    waiting?.();
    waiting = undefined;
    query = "";
    asked = "";
    viewed = false;
    if (offer) {
      offer = undefined;
      draw();
    }
  };
  const ask = async (id: string) => {
    loading = true;
    asked = query;
    const answer = await session.read("/self_serve_suggestions", {
      answers_limit: limit,
      query: asked,
    });
    loading = false;
    if (signal.aborted || id !== conversation() || !query) {
      return;
    }
    if (query !== asked) {
      void ask(id);
      return;
    }
    if (!answer) {
      return;
    }
    const known = id === "new" ? undefined : id;
    metrics.add(["received", "composer_smart_suggestions", "messenger", {}], {
      query: asked,
      ...(known && { conversation_id: known }),
      ...answer,
    });
    const found = rowsOf(answer.suggestions);
    viewed ||= found.length > 0;
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    offer = {
      loading: false,
      isViewed: viewed,
      isDismissed: false,
      suggestions: found,
      prompt: [
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        {
          type: "paragraph",
          text: found.length ? labels.related : labels.unrelated,
        },
      ],
      priority,
      composer_disabled: answer.composer_disabled === true,
    };
    if (found.length) {
      metrics.add(["received", "composer_suggestions"], {
        ...offer,
        url: metrics.safeUrl(),
      });
    }
    draw();
  };

  return {
    clear,
    /** Stay silent for a month. */
    dismiss() {
      writeStorage("localStorage", key, String(Date.now()));
      clear();
    },
    enabled,
    /** The visitor changed the text. */
    input(text: string) {
      query = text.trim();
      if (!query) {
        clear();
        return;
      }
      if (!enabled()) {
        return;
      }
      waiting ??= later(signal, interval, () => {
        waiting = undefined;
        const id = conversation();
        if (id && query && query !== asked && !loading) {
          void ask(id);
        }
      });
    },
    parts(): Fields[] {
      return offer && viewed
        ? [
            {
              author: { is_bot: true, type: "admin" },
              blocks: offer.prompt,
              id: typedPart,
              reply_options: [
                ...rowsOf(offer.suggestions),
                { text: labels.dismiss, uuid: dismissReply },
              ],
            },
          ]
        : [];
    },
    /** The suggestion that the visitor chose. */
    pick(uuid: string): TypedChoice | undefined {
      const suggestion = rowsOf(offer?.suggestions).find(
        (item) => idOf(item.uuid) === uuid
      );
      if (!offer || !suggestion) {
        return;
      }
      const choice = { offer, query, suggestion };
      clear();
      return choice;
    },
  };
};
