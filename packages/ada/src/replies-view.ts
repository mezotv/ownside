import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";

import { splitReplies } from "./announcements.js";
import { nameOf, renderCards } from "./cards-view.js";
import { isPhone } from "./device.js";
import { acceptOf } from "./file-rules.js";
import { icon } from "./icons.js";
import type { ContentOf, Message, QuickReply } from "./messages.js";
import { action, moveWithArrows } from "./ui.js";
import type { Ui } from "./ui.js";

/** What a visitor did with a question before answering it. */
export interface Draft {
  card: number;
  chosen: Set<string>;
  expanded: boolean;
}
export const createDraft = (): Draft => ({
  card: 0,
  chosen: new Set(),
  expanded: false,
});

export interface RepliesOptions {
  content: ContentOf<"quick_replies">;
  disabled: boolean;
  draft: Draft;
  message: Message;
}

const several = (ui: Ui, options: RepliesOptions, replies: QuickReply[]) => {
  const { disabled, draft, message } = options;
  const { engine, refresh, text } = ui;
  const menu = element("div", {
    "aria-label": text("CARD_OPTIONS"),
    class: "several",
    role: "menu",
  });
  for (const reply of replies) {
    const { label } = reply;
    const isChosen = draft.chosen.has(label);
    menu.append(
      action(
        {
          checked: isChosen,
          className: "check-row",
          disabled,
          focus: `check-${label}`,
          onClick() {
            if (isChosen) {
              draft.chosen.delete(label);
            } else {
              draft.chosen.add(label);
            }
            refresh();
          },
          role: "menuitemcheckbox",
        },
        element("span", { "aria-hidden": "true", class: "box" }),
        label
      )
    );
  }
  moveWithArrows(menu, "[role=menuitemcheckbox]");
  return [
    menu,
    action(
      {
        className: "chip",
        disabled: disabled || draft.chosen.size === 0,
        onClick: () =>
          engine.sending.chooseSeveral(
            message,
            replies
              .map((reply) => reply.label)
              .filter((label) => draft.chosen.has(label))
          ),
      },
      text("CONFIRM")
    ),
  ];
};

const uploadButton = (ui: Ui, label: string) => {
  const { engine, text } = ui;
  const { rules } = engine.files;
  const input = element("input", {
    accept: rules && acceptOf(rules),
    hidden: true,
    multiple: true,
    type: "file",
  });
  input.addEventListener("change", () => {
    engine.files.choose([...(input.files ?? [])]);
    input.value = "";
  });
  return [
    input,
    action(
      {
        className: "chip",
        icon: "attach",
        onClick: () => input.click(),
      },
      label || text("ATTACH_FILE")
    ),
  ];
};

/** The answers a bot suggests. */
export const renderReplies = (ui: Ui, options: RepliesOptions): Child[] => {
  const { content, disabled, draft, message } = options;
  const { engine, refresh, text } = ui;
  const { account } = engine.context;
  const { controls, hidden, shown } = splitReplies(
    engine.context,
    content,
    draft.expanded
  );
  const button = (reply: QuickReply, className: string) =>
    action(
      {
        className,
        disabled,
        onClick: () => engine.sending.answerReply(message, reply),
      },
      nameOf(reply)
    );
  const upload =
    content.upload && !disabled ? uploadButton(ui, content.upload.label) : [];
  const last = controls.map((reply) => button(reply, "button plain"));
  const isCards =
    shown.length > 0 &&
    shown.every(
      ({ buttonType, card }) => buttonType === "accepted_value" && card
    ) &&
    shown.some(({ card }) => card?.image || card?.description || card?.link);
  if (isCards) {
    return [...upload, ...renderCards(ui, options, shown), ...last];
  }
  if (content.multiple) {
    return [...upload, ...several(ui, options, shown), ...last];
  }
  const layout =
    content.layout ?? account.replyLayout[isPhone() ? "narrow" : "wide"];
  return [
    element(
      "div",
      { class: `chips ${layout}` },
      ...upload,
      ...shown.map((reply) => button(reply, "chip")),
      hidden
        ? action(
            {
              className: "chip",
              label: text("MORE_OPTIONS"),
              onClick() {
                draft.expanded = true;
                refresh();
              },
            },
            "…"
          )
        : undefined
    ),
    ...last,
  ];
};

/** Dates and similar choices, one of which the visitor picks. */
export const renderOptions = (
  ui: Ui,
  message: Message,
  content: ContentOf<"options_message">,
  answer: { chosen?: string | undefined; disabled: boolean }
) => {
  const list = element("div", {
    "aria-label": ui.text("CHOOSE_AN_OPTION"),
    class: "options",
    role: "listbox",
  });
  for (const [index, option] of content.options.entries()) {
    const isChosen = option.id === answer.chosen;
    const isOff = answer.disabled && !isChosen;
    const node = element(
      "div",
      {
        "aria-disabled": isOff ? "true" : undefined,
        "aria-selected": String(isChosen),
        class: "option",
        role: "option",
        tabindex: answer.disabled || index > 0 ? -1 : 0,
      },
      element("span", {}, option.label),
      " ",
      option.description
        ? element("span", { class: "small" }, option.description)
        : undefined
    );
    const choose = () => {
      if (!answer.disabled) {
        ui.engine.sending.chooseOption(message, option.id, option.label);
      }
    };
    node.addEventListener("click", choose);
    node.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        choose();
      }
    });
    list.append(node);
  }
  moveWithArrows(list, "[role=option]");
  return list;
};

/** The question whether an answer helped. */
export const renderReview = (ui: Ui, message: Message) => {
  const { engine, text } = ui;
  const given = engine.state.reviews.get(message.key);
  const button = (value: 0 | 1) => {
    if (given !== undefined && given !== value) {
      return;
    }
    return action(
      {
        className: "review",
        disabled: given !== undefined,
        label: text(value ? "MARK_AS_HELPFUL" : "MARK_AS_UNHELPFUL"),
        onClick: () => engine.extras.review(message, value === 1),
        pressed: given === undefined ? undefined : true,
      },
      value ? "👍" : "👎"
    );
  };
  return element(
    "div",
    {
      "aria-label": text("WAS_THIS_HELPFUL?"),
      class: "reviews",
      role: "group",
    },
    button(1),
    button(0)
  );
};

export const failure = (ui: Ui, message: Message) => {
  const label = ui.text("MESSAGE_DELIVERY_FAIL");
  return [
    element("span", { class: "sr", role: "alert" }, label),
    action(
      {
        className: "retry",
        onClick: () => ui.engine.sending.retry(message),
      },
      icon("retry"),
      label
    ),
  ];
};
