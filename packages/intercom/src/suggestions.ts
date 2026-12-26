import { fieldsOf, isPresent, numberOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { idOf, rowsOf } from "./data.js";
import type { Services } from "./services.js";

const promptId = "suggestions";

/** Suggestions in the form that Intercom reports. */
// oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
const reported = (offer: Fields): Fields => ({
  composerDisabled: offer.composer_disabled,
  prompt: offer.prompt,
  rulesetId: offer.ruleset_id,
  suggestions: rowsOf(offer.suggestions).map((item) => ({
    preAction: item.pre_action,
    text: item.text,
    uuid: item.uuid,
  })),
  updatedAt: offer.updated_at,
  priority: offer.priority,
  snapshotId: offer.snapshot_id,
  welcomeParts: offer.welcome_parts ?? [],
  finIsFirst: false,
  isInboundBotSuggestions: true,
});

/** Topics that the workspace offers before the first message. */
export const createSuggestions = ({ data, metrics }: Services) => {
  /** Rules that matched in the page, by their ID. */
  const matched = new Map<string, Fields>();
  let told: Fields | undefined;
  let silent = false;

  const current = () =>
    [...matched.values(), fieldsOf(data.open.composer_suggestions)]
      .filter((offer) => rowsOf(offer.suggestions).length)
      .toSorted(
        (left, right) =>
          (numberOf(left.priority) ?? Infinity) -
          (numberOf(right.priority) ?? Infinity)
      )
      .at(0);
  const find = (uuid: string) =>
    rowsOf(current()?.suggestions).find((item) => idOf(item.uuid) === uuid);

  // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
  return {
    /** Report the choice of one topic. */
    chosen(offer: Fields, suggestion: Fields) {
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      metrics.add(["clicked", "composer_suggestions"], {
        conversationSuggestions: reported(offer),
        composerContent: "",
        suggestion: {
          preAction: suggestion.pre_action,
          text: suggestion.text,
          uuid: suggestion.uuid,
        },
      });
    },
    current,
    find,
    /** What the first message says about the offer that the visitor passed over. */
    passed(): Fields {
      const offer = current();
      return offer
        ? {
            composer_suggestions: JSON.stringify(reported(offer).suggestions),
            ...(isPresent(offer.snapshot_id) && {
              composer_disabled: offer.composer_disabled,
              snapshot_id: offer.snapshot_id,
            }),
          }
        : {};
    },
    forget(rule: string) {
      matched.delete(rule);
    },
    match(rule: string, offer: Fields) {
      matched.set(rule, offer);
    },
    /** The offer as parts of a conversation. */
    parts(): Fields[] {
      const offer = current();
      if (!offer) {
        return [];
      }
      const author = {
        type: "admin",
        ...fieldsOf(fieldsOf(data.open.active_bot).participant),
      };
      const spoken = Array.isArray(offer.parts) ? offer.parts : [];
      return [
        ...spoken.map((blocks, index) => ({
          author: { type: "admin", ...fieldsOf(offer.operator) },
          blocks,
          id: `suggestion-parts-${index}`,
        })),
        ...rowsOf(offer.welcome_parts).map((part, index) => ({
          author,
          ...part,
          id: `welcome-${index}`,
        })),
        {
          author,
          blocks: spoken.length ? [] : (offer.prompt ?? []),
          id: promptId,
          reply_options: offer.suggestions ?? [],
        },
      ];
    },
    /** Report the offer once each time the visitor starts a conversation. */
    tell() {
      const offer = current();
      if (offer && !silent && offer !== told) {
        told = offer;
        metrics.add(["received", "composer_suggestions"], {
          ...reported(offer),
          url: metrics.safeUrl(),
        });
      }
    },
    /** Report the offer again for the next conversation, or never. */
    untell(skips: boolean) {
      silent = skips;
      told = undefined;
    },
    /** Whether the visitor has to choose a topic instead of writing. */
    get only() {
      const offer = current();
      return isPresent(offer?.composer_disabled)
        ? offer.composer_disabled === true
        : false;
    },
  };
};
