import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import type { Chat } from "@ownside/widget/chat";
import { element } from "@ownside/widget/dom";

import { rowsOf } from "./data.js";
import type { Services } from "./services.js";
import type { Thread } from "./thread.js";
import { button } from "./ui.js";

/** On a narrow page the field folds away while the visitor scrolls. */
const narrow = 480;
/** Query parameter with which a page tries this on a wide window. */
const nudgeParameter = "enableNudge";

const folds = () =>
  window.innerWidth <= narrow ||
  new URLSearchParams(window.location.search).get(nudgeParameter) === "true";

/** A small field, the field with suggestions, or the whole conversation. */
type Stage = "bar" | "compact" | "full";

export interface SpotlightHandlers {
  chat: () => Chat | undefined;
  /** The messenger left the small field, or went back to it. */
  shown: (open: boolean) => void;
  thread: Thread;
}

/** A message field at the bottom of the page that grows into a conversation. */
export const createSpotlight = (
  { data, labels, layout, metrics, session, signal }: Services,
  { chat, shown, thread }: SpotlightHandlers
) => {
  const facts = { fin_only: "true" };
  const offers = element("div", { class: "offers", hidden: true });
  let stage: Stage | undefined;
  /** The visitor presses something, so the field may lose the focus. */
  let pressing = false;

  const texts = () =>
    rowsOf(fieldsOf(data.launcher.layout).aiSuggestions).filter((item) =>
      textOf(item.text)
    );
  const choose = (item: Fields, position: number) => {
    const text = textOf(item.text) ?? "";
    metrics.add(
      ["clicked", "engagement_button", "messenger", "fin_quick_reply_buttons"],
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      {
        text,
        position,
        all_suggestions: JSON.stringify(texts().map((other) => other.text)),
        ...facts,
        page_url: metrics.pageUrl(),
      }
    );
    void thread.sendText(text, false, {
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      suggestion: {
        text,
        uuid: crypto.randomUUID(),
        type: "messenger_suggested_content",
        smart_suggestion_group_uuid: item.groupUuid,
      },
    });
  };
  const meeting = element("div", { class: "offers", hidden: true });
  const drawMeeting = () => {
    const wanted =
      session.state.settings.show_book_meeting_button ??
      data.launcher.show_book_meeting_button;
    const visible =
      wanted === true && stage === "bar" && thread.current === "new";
    meeting.hidden = !visible;
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    meeting.replaceChildren(...(visible ? [meetingButton] : []));
  };
  const drawOffers = () => {
    drawMeeting();
    const items = texts();
    const visible =
      stage === "compact" && thread.current === "new" && items.length > 0;
    if (visible && offers.hidden) {
      offers.replaceChildren(
        ...items.map((item, position) =>
          button(textOf(item.text) ?? "", () => choose(item, position))
        )
      );
      metrics.add(
        ["viewed", "engagement_button", "messenger", "fin_quick_reply_buttons"],
        {
          suggestions: JSON.stringify(
            // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
            items.map((item, position) => ({ text: item.text, position }))
          ),
          ...facts,
          page_url: metrics.pageUrl(),
        }
      );
      const groups = new Set(
        items.flatMap((item) => textOf(item.groupUuid) ?? [])
      );
      if (groups.size) {
        void session.read("/smart_suggestion_impressions", {
          group_uuids: [...groups],
        });
      }
    }
    offers.hidden = !visible;
  };
  const isFolded = () => chat()?.host.element.dataset.nudged !== undefined;
  const unfold = (trigger?: string) => {
    if (isFolded()) {
      delete chat()?.host.element.dataset.nudged;
      if (trigger) {
        metrics.add(["expand", "messenger", "messenger", "fin-messenger"], {
          trigger,
        });
      }
    }
  };
  const nudge = button(
    labels.askHere,
    () => unfold("nudge_pill_click"),
    "nudge"
  );
  nudge.addEventListener("mouseenter", () => {
    if (window.innerWidth > narrow) {
      unfold("nudge_pill_hover");
    }
  });
  window.addEventListener(
    "scroll",
    () => {
      const host = chat()?.host.element;
      if (host && stage === "bar" && !isFolded() && folds()) {
        metrics.add(["collapse", "messenger", "messenger", "fin-messenger"], {
          trigger: "host_page_scroll",
        });
        host.dataset.nudged = "";
      }
    },
    { passive: true, signal }
  );
  const set = (next: Stage) => {
    const before = stage;
    const host = chat()?.host.element;
    if (!host || before === next) {
      return;
    }
    unfold();
    stage = next;
    host.dataset.stage = next;
    if (next === "bar") {
      const { activeElement } = host.shadowRoot ?? document;
      if (activeElement instanceof HTMLElement && host.shadowRoot) {
        activeElement.blur();
      }
    }
    drawOffers();
    if ((before ?? "bar") !== "bar" && next === "bar") {
      shown(false);
    } else if ((before ?? "bar") === "bar" && next !== "bar") {
      shown(true);
    }
  };

  const meetingButton = button(labels.bookMeeting, () => {
    const topics = thread.suggestions.current() !== undefined;
    if (topics || thread.holdsMessages) {
      // The visitor has to pick a topic or give an address first.
      metrics.add(
        ["clicked", "book_meeting_button", "messenger", "shrinked_composer"],
        { ...facts, workflow_active: topics }
      );
      thread.logNew();
    } else {
      void thread.sendText(labels.bookMeeting, false, {
        extra: { from_book_meeting_button: true },
      });
    }
    set("full");
  });
  const focused = () => {
    if (stage !== "bar") {
      return;
    }
    const { current } = thread;
    const known = current === "new" ? undefined : current;
    metrics.add(
      ["clicked", "new_conversation", "messenger", "shrinked_composer"],
      { conversationId: known, ...facts }
    );
    set(known ? "full" : "compact");
    if (known) {
      thread.look();
    }
  };
  const blurred = () => {
    if (stage === "compact" && !pressing && !chat()?.composer.value) {
      metrics.add(["collapse", "messenger", "messenger", "fin-messenger"], {
        trigger: "composer_blur",
      });
      set("bar");
    }
  };

  return {
    /** Prepare a new window. */
    attach({ composer, host }: Chat) {
      stage = undefined;
      offers.hidden = true;
      const panel = host.root.querySelector(".panel");
      composer.element.addEventListener("focusin", focused);
      panel?.addEventListener("pointerdown", () => {
        pressing = true;
      });
      window.addEventListener(
        "pointerup",
        () => {
          pressing = false;
        },
        { signal }
      );
      panel?.addEventListener("focusout", (event) => {
        if (
          event instanceof FocusEvent &&
          !(event.relatedTarget instanceof Node)
        ) {
          blurred();
        }
      });
    },
    /** The visitor chose the close button. */
    collapse() {
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      metrics.add(["clicked", "close_button"], {
        space_opened: "home",
        source: "close_button",
      });
      set("bar");
    },
    drawMeeting,
    expand: () => set("full"),
    /** Take the field off the page. */
    hide() {
      const open = stage !== undefined && stage !== "bar";
      thread.looked();
      metrics.add(["viewed", "messages", "messenger", "fin-messenger"]);
      stage = undefined;
      offers.hidden = true;
      if (open) {
        shown(false);
      }
    },
    get isOpen() {
      return layout.name === "spotlight" && (stage ?? "bar") !== "bar";
    },
    meeting,
    nudge,
    offers,
    rest: () => set("bar"),
  };
};

export type Spotlight = ReturnType<typeof createSpotlight>;
