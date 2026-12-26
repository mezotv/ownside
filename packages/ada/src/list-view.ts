import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";

import type { ContentOf, Message } from "./messages.js";
import type { ListQuestion } from "./state.js";
import { action, moveWithArrows } from "./ui.js";
import type { Ui } from "./ui.js";

export interface OpenList {
  content: ContentOf<"surfaceable_list_selection">;
  message: Message;
  question: ListQuestion;
}

/** The list that the visitor has to choose from, if there is one. */
export const openList = ({ engine }: Ui): OpenList | undefined => {
  const { context, state } = engine;
  const { list: question } = state;
  if (!question) {
    return;
  }
  for (const message of context.transcript.all.toReversed()) {
    const { content } = message;
    if (content.type === "surfaceable_list_selection") {
      return { content, message, question };
    }
  }
};

/** Choices that take the place of the message field. */
export const renderList = (
  ui: Ui,
  { content, question }: OpenList,
  chosen: Set<number>
): Child[] => {
  const { engine, refresh, text } = ui;
  const { items, multiple, prompt } = content;
  const { cancelId, exitLabel, optional } = question;
  const menu = element("div", {
    "aria-label": prompt,
    class: "choices",
    role: "menu",
  });
  for (const [index, label] of items.entries()) {
    const isChosen = chosen.has(index);
    menu.append(
      action(
        {
          checked: isChosen,
          className: multiple ? "check-row" : "check-row single",
          focus: `choice-${index}`,
          onClick() {
            if (!multiple) {
              chosen.clear();
              chosen.add(index);
            } else if (!chosen.delete(index)) {
              chosen.add(index);
            }
            refresh();
          },
          role: multiple ? "menuitemcheckbox" : "menuitemradio",
        },
        element("span", { "aria-hidden": "true", class: "box" }),
        label
      )
    );
  }
  moveWithArrows(menu, "button");
  const positions = [...chosen].toSorted((left, right) => left - right);
  const cancel = (label: string) =>
    cancelId === undefined
      ? undefined
      : action(
          {
            className: "button plain",
            onClick: () => engine.sending.trigger(label, cancelId),
          },
          label
        );
  return [
    menu,
    action(
      {
        className: "button primary",
        disabled: chosen.size === 0,
        focus: "confirm",
        onClick: () =>
          engine.sending.submitList(
            positions.flatMap((index) => items[index] ?? []),
            positions
          ),
      },
      text("CONFIRM")
    ),
    optional ? cancel(text("SKIP_CAPTURE")) : undefined,
    exitLabel === undefined ? undefined : cancel(exitLabel || text("CANCEL")),
  ];
};
