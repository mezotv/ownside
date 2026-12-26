import { element } from "@ownside/widget/dom";

import type { Message } from "./messages.js";
import { hidden } from "./ui.js";
import type { Ui } from "./ui.js";
import { openCaptions } from "./voice-captions.js";
import { isInCall } from "./voice-state.js";

const rich = new Set<string>(["picture", "quick_replies"]);
/** Steps after which an older turn does not fade any further. */
const oldest = 5;

export interface Stage {
  /** Something was said in the call. */
  hasTurn: boolean;
  /** The transcript is hidden, so only pictures and choices show up. */
  isBare: boolean;
  isCall: boolean;
  messages: readonly Message[];
  showsIntro: boolean;
  showsSplash: boolean;
}

/** During a call the chat only shows what belongs to the call. */
export const stageOf = (
  { engine }: Pick<Ui, "engine">,
  messages: readonly Message[]
): Stage => {
  const { voice } = engine.state;
  if (!voice || !isInCall(voice)) {
    return {
      hasTurn: false,
      isBare: false,
      isCall: false,
      messages,
      showsIntro: true,
      showsSplash: false,
    };
  }
  const said = messages.filter(({ key }) => !voice.before.has(key));
  const isUnsent = voice.captions.some(({ refused }) => refused);
  const hasTurn = said.length > 0 || openCaptions(voice, said).length > 0;
  const latest = said.slice(
    said.findLastIndex(({ sender }) => sender === "user") + 1
  );
  const isRich = latest.some(({ content }) => rich.has(content.type));
  const isBare = !voice.transcript;
  return {
    hasTurn,
    isBare,
    isCall: true,
    messages: isBare ? latest.filter(() => isRich) : said,
    showsIntro: isBare && hasTurn && !isRich,
    showsSplash: !hasTurn && !isUnsent,
  };
};

/** Tells screen reader users what to do. Others see the timer and the buttons. */
export const createSplash = ({ text }: Pick<Ui, "text">) =>
  element(
    "div",
    { class: "splash" },
    hidden(text("VOICE_SPLASH_TITLE")),
    " ",
    hidden(text("VOICE_SPLASH_BODY"))
  );

/** Older turns fade, so that the newest one stands out. */
export const fadeTurns = (
  { isBare, isCall, messages }: Stage,
  rowOf: (message: Message) => HTMLElement | undefined
) => {
  let age = 0;
  let before: boolean | undefined;
  for (const message of messages.toReversed()) {
    const isVisitor = message.sender === "user";
    age += before !== undefined && before !== isVisitor ? 1 : 0;
    before = isVisitor;
    const row = rowOf(message);
    if (row && isCall && !isBare) {
      row.dataset.age = String(Math.min(age, oldest));
    } else if (row) {
      delete row.dataset.age;
    }
  }
};
