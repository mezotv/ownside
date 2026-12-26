import { element, iconButton } from "@ownside/widget/dom";

import type { Services } from "./services.js";
import { button } from "./ui.js";

const highlightName = "ownside-intercom-match";
const dense =
  /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}|\p{Extended_Pictographic}/u;
/** One letter matches too much, except where one sign is a word. */
const isPhrase = (text: string) => {
  const letters = text.trim().normalize("NFC");
  return dense.test(letters) || [...letters].length > 1;
};
const fold = (text: string) => text.normalize("NFKC").toLowerCase();

interface Point {
  node: Text;
  offset: number;
}
const pointsOf = (length: number, node: Text, offset: number) =>
  Array.from({ length }, (): Point => ({ node, offset }));
/** Find each place in the text of a message. A match can cross elements. */
const matchesIn = (node: Element, phrase: string) => {
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  const points: Point[] = [];
  let text = "";
  while (walker.nextNode()) {
    const { currentNode } = walker;
    if (currentNode instanceof Text) {
      let offset = 0;
      for (const letter of currentNode.data) {
        const folded = fold(letter);
        text += folded;
        points.push(...pointsOf(folded.length, currentNode, offset));
        offset += letter.length;
      }
    }
  }
  const found: Range[] = [];
  let at = text.indexOf(phrase);
  while (at !== -1) {
    const from = points[at];
    const last = points[at + phrase.length - 1];
    if (from && last) {
      const range = document.createRange();
      range.setStart(from.node, from.offset);
      range.setEnd(last.node, last.offset + 1);
      found.push(range);
    }
    at = text.indexOf(phrase, at + phrase.length);
  }
  return found;
};

interface Search {
  id: string;
  matches: number;
  moves: number;
  phrase: string;
}

/** A bar that finds text in the open conversation. */
export const createConversationSearch = (
  { labels, metrics, signal }: Services,
  messages: Element
) => {
  let id: string | undefined;
  let found: Range[] = [];
  /** Counted from the oldest match. */
  let active = 0;
  /** The last search, until it is reported. */
  let pending: Search | undefined;
  const input = element("input", {
    "aria-label": labels.search,
    class: "search",
    placeholder: labels.search,
    type: "search",
  });
  const counter = element(
    "span",
    { "aria-atomic": "true", "aria-live": "polite" },
    "0/0"
  );
  const report = () => {
    if (pending) {
      metrics.add(
        ["searched", "conversation_search", "messenger", "in_conversation"],
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        {
          conversation_id: pending.id,
          query_length: pending.phrase.length,
          match_count: pending.matches,
          navigation_count: pending.moves,
        }
      );
      pending = undefined;
    }
  };
  const mark = () => {
    if ("highlights" in CSS) {
      const range = found[active];
      if (range) {
        CSS.highlights.set(highlightName, new Highlight(range));
      } else {
        CSS.highlights.delete(highlightName);
      }
    }
  };
  const show = () => {
    counter.textContent = `${found.length ? found.length - active : 0}/${found.length}`;
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    older.disabled = found.length === 0;
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    newer.disabled = found.length === 0;
    mark();
    found[active]?.startContainer.parentElement?.scrollIntoView({
      block: "nearest",
    });
  };
  const move = (step: number) => {
    if (found.length) {
      active = (active + step + found.length) % found.length;
      if (pending) {
        pending.moves += 1;
      }
      show();
    }
  };
  const older = button("↑", () => move(-1), "secondary", labels.matchNext);
  const newer = button("↓", () => move(1), "secondary", labels.matchPrevious);
  let last = "";
  const search = () => {
    const { value } = input;
    const shortened = value !== last && last.startsWith(value);
    last = value;
    const phrase = isPhrase(value)
      ? fold(value).replaceAll(/\s+/gu, " ").trim()
      : "";
    found = phrase
      ? [...messages.querySelectorAll(".bubble")].flatMap((node) =>
          matchesIn(node, phrase)
        )
      : [];
    active = Math.max(0, found.length - 1);
    if (!value) {
      report();
    } else if (id && phrase && !(shortened && pending)) {
      pending = { id, matches: found.length, moves: 0, phrase: value };
    }
    show();
  };
  const close = () => {
    if (id !== undefined) {
      report();
      id = undefined;
      found = [];
      active = 0;
      last = "";
      input.value = "";
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      bar.hidden = true;
      mark();
    }
  };
  const exit = iconButton("close", labels.closeSearch);
  const bar = element(
    "div",
    {
      class: "finder",
      hidden: true,
      role: "search",
    },
    input,
    counter,
    older,
    newer,
    exit
  );
  exit.addEventListener("click", close);
  input.addEventListener("input", search);
  bar.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (
      event.key === "Enter" &&
      event.target === input &&
      !event.isComposing
    ) {
      event.preventDefault();
      move(event.shiftKey ? 1 : -1);
    }
  });
  window.addEventListener(
    "pagehide",
    () => {
      report();
      void metrics.flush(true);
    },
    { signal }
  );
  signal.addEventListener(
    "abort",
    () => {
      found = [];
      mark();
    },
    { once: true }
  );
  messages.before(bar);
  return {
    close,
    open(conversation: string) {
      close();
      id = conversation;
      bar.hidden = false;
      show();
      input.focus();
      metrics.add(["opened", "conversation_search", "messenger", "more_menu"], {
        conversation_id: conversation,
      });
    },
  };
};

export type ConversationSearch = ReturnType<typeof createConversationSearch>;
