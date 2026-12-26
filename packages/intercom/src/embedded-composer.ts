import { textOf, fieldsOf } from "@ownside/core/values";
import type { Chat } from "@ownside/widget/chat";

import {
  authorName,
  continuable,
  idOf,
  lastAdminPart,
  orderedConversations,
  updatedAt,
} from "./data.js";
import { heightOf } from "./page.js";
import type { Services } from "./services.js";
import { button } from "./ui.js";

const hour = 3_600_000;
const name = "embedded_composer";
const ageGroup = (hours: number) => {
  if (hours < 1) {
    return "0-1h";
  }
  return hours < 6 ? "1-6h" : "6-12h";
};
type Source = "continue_offer" | "escape" | "host_api" | "submit";

/** Only a message field in the page, until the visitor writes something. */
export const createEmbeddedComposer = (
  { data, emit, labels, layout, metrics, session, signal }: Services,
  chat: () => Chat | undefined,
  /** Continue a conversation inside the messenger. */
  continueWith: (id: string) => void
) => {
  let expanded = false;
  let last = "";
  let observer: ResizeObserver | undefined;
  /** What the visitor saw of the offer to continue a conversation. */
  const offers = new Map<string, "expired" | "shown">();
  let offer: HTMLElement | undefined;

  const enabled = () =>
    layout.inline &&
    session.state.settings.messenger_embedded_composer === true &&
    data.features.messenger_embedded_composer === true;
  const footerOf = () =>
    chat()?.host.root.querySelector<HTMLElement>(".footer");
  const tell = () => {
    const height = heightOf(footerOf());
    if (!enabled() || !height) {
      return;
    }
    const [, known = "0"] = last.split(" ");
    // The size of the field stays the same while the conversation is around it.
    const size = expanded ? Number(known) : height;
    const state = expanded ? "expanded" : "resting";
    if (last !== `${state} ${size}`) {
      last = `${state} ${size}`;
      // oxlint-disable-next-line sort-keys -- The page receives the fields in this order.
      emit("resize", { state, height: size });
    }
  };
  const draw = () => {
    const host = chat()?.host.element;
    if (host && enabled()) {
      host.dataset.composer = expanded ? "expanded" : "resting";
      tell();
    }
  };
  const removeOffer = () => {
    offer?.remove();
    offer = undefined;
  };
  const expand = (source: Source) => {
    if (!enabled() || expanded) {
      return;
    }
    expanded = true;
    removeOffer();
    metrics.add(["viewed", "conversation_picker", "messenger", "compact"]);
    metrics.add(["expanded", name, "messenger", source]);
    draw();
  };
  const collapse = (source: Source) => {
    if (enabled() && expanded) {
      expanded = false;
      metrics.add(["collapsed", name, "messenger", source]);
      draw();
    }
  };
  const expire = (id: string, age: number, trigger: string) => {
    if (offers.get(id) !== "expired") {
      offers.set(id, "expired");
      metrics.add(
        [
          "expired",
          "continue_conversation_offer",
          "messenger",
          `${name}:${trigger}`,
        ],
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        { trigger, age_hours: Math.floor(age / hour), conversation_id: id }
      );
    }
  };

  signal.addEventListener("abort", () => observer?.disconnect(), {
    once: true,
  });
  return {
    attach({ host }: Chat) {
      observer?.disconnect();
      expanded = false;
      last = "";
      if (!enabled()) {
        return;
      }
      metrics.add(["viewed", name, "messenger", "host_region"]);
      const footer = footerOf();
      observer = new ResizeObserver(tell);
      if (footer) {
        observer.observe(footer);
      }
      host.root.addEventListener("keydown", (event) => {
        if (
          event instanceof KeyboardEvent &&
          event.key === "Escape" &&
          expanded
        ) {
          event.stopPropagation();
          collapse("escape");
        }
      });
      draw();
    },
    collapse,
    draw,
    expand,
    /** Offer the newest conversation again while it is recent. */
    offer(trigger = "boot") {
      if (!enabled() || expanded) {
        return;
      }
      removeOffer();
      const recent = continuable(data);
      const newest =
        recent ??
        orderedConversations(data).find(
          (item) => item.prevent_end_user_replies !== true
        );
      if (!newest) {
        return;
      }
      const id = idOf(newest.id);
      const age = Date.now() - updatedAt(newest);
      if (!recent) {
        expire(id, age, trigger);
        return;
      }
      if (!offers.has(id)) {
        offers.set(id, "shown");
        metrics.add(
          ["shown", "continue_conversation_offer", "messenger", name],
          { conversation_id: id }
        );
      }
      const author = authorName(fieldsOf(lastAdminPart(newest)?.author));
      offer = button(
        [textOf(newest.title) ?? author, labels.continueConversation]
          .filter(Boolean)
          .join(": "),
        () => {
          const now = Date.now() - updatedAt(newest);
          if (!continuable(data)) {
            removeOffer();
            expire(id, now, "click");
            return;
          }
          metrics.add(
            [
              "taken",
              "continue_conversation_offer",
              "messenger",
              `${name}:${ageGroup(now / hour)}`,
            ],
            // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
            { conversation_id: id, age_hours: Math.floor(now / hour) }
          );
          expand("continue_offer");
          continueWith(id);
        }
      );
      chat()?.composer.element.before(offer);
    },
    /** The service answered, so everything around the field is known. */
    ready() {
      const host = chat()?.host.element;
      if (host && enabled()) {
        host.dataset.ready = "";
        tell();
      }
    },
  };
};

export type EmbeddedComposer = ReturnType<typeof createEmbeddedComposer>;
