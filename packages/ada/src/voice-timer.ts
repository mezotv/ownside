import { element } from "@ownside/widget/dom";

import { setText } from "./ui.js";
import type { Ui } from "./ui.js";

const two = (value: number) => String(value).padStart(2, "0");
export const durationText = (milliseconds: number) => {
  const all = Math.max(0, Math.floor(milliseconds / 1000));
  return `${Math.floor(all / 60)}:${two(all % 60)}`;
};

/** How long the call has lasted. */
export const createTimer = ({
  engine,
  scope,
  text,
}: Pick<Ui, "engine" | "scope" | "text">) => {
  const node = element("span", {
    "aria-label": text("VOICE_CALL_DURATION"),
    class: "call-timer",
    role: "timer",
  });
  const update = () => {
    const startedAt = engine.state.voice?.startedAt;
    setText(
      node,
      startedAt === undefined ? "" : durationText(Date.now() - startedAt)
    );
  };
  scope.interval(update, 250);
  return { node, update };
};
