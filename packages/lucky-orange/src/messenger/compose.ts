import { emojis, findEmoji } from "./emoji.js";
import type { Kit, View } from "./kit.js";
import type { Model } from "./model.js";
import { createTyping } from "./typing.js";

const mostMatches = 8;

const matching = (name: string) =>
  emojis.filter((item) => item.name.includes(name)).slice(0, mostMatches);

/** The field where the visitor writes. */
export const createCompose = (
  { button, make }: Kit,
  model: Model,
  chooseFiles: () => void
): View => {
  const { chat, conversations } = model;
  const typing = createTyping((payload) => {
    if (conversations.active) {
      chat.tellTyping(conversations.active, payload);
    }
  }, model.typingPreview);
  const draft = make("textarea", { class: "draft", rows: "1" });
  const picker = make("div", {
    "aria-label": "Emoji",
    class: "emoji",
    hidden: "",
    role: "group",
  });
  let isPicking = false;

  /** The name after a colon, such as `:smi`. */
  const query = () =>
    /(?:^|\s):(?<name>[\w+-]{2,})$/u.exec(
      draft.value.slice(0, draft.selectionStart)
    )?.groups?.name;
  const sendButton = button("Send", undefined, {
    class: "icon send",
    icon: "send",
  });
  const actions = {
    insert(name: string) {
      const end = draft.selectionStart;
      const start = end - (query()?.length ?? -1) - 1;
      draft.setRangeText(`${findEmoji(name) ?? ""} `, start, end, "end");
      isPicking = false;
      draft.focus();
      // A change by script does not report itself.
      actions.onInput();
    },
    onInput() {
      typing.change(draft.value);
      actions.update();
    },
    async send() {
      const { active } = conversations;
      const text = draft.value;
      if (!text.trim() || !active || model.isBlocked) {
        return;
      }
      typing.sent(text);
      draft.value = "";
      draft.focus();
      actions.update();
      try {
        await chat.say(active, text);
      } catch {
        // Give the text back, unless the visitor already writes something else.
        draft.value ||= text;
        actions.update();
      }
    },
    update() {
      const isNew = conversations.active?.status === "new";
      draft.placeholder = isNew
        ? "Enter message here..."
        : "Enter reply here...";
      draft.ariaLabel = draft.placeholder;
      draft.disabled = model.isBlocked;
      sendButton.disabled = !draft.value.trim();
      actions.updatePicker();
    },
    updatePicker() {
      const name = query();
      const shown = name === undefined ? emojis : matching(name);
      const isOpen = isPicking || (name !== undefined && shown.length > 0);
      picker.hidden = !isOpen;
      picker.replaceChildren(
        ...(isOpen ? shown : []).map((item) =>
          button(item.character, () => actions.insert(item.name), {
            "aria-label": item.name.replaceAll("_", " "),
          })
        )
      );
    },
  };
  sendButton.addEventListener("click", () => {
    void actions.send();
  });
  draft.addEventListener("input", actions.onInput);
  draft.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !picker.hidden) {
      event.stopPropagation();
      isPicking = false;
      picker.hidden = true;
    }
    if (event.key !== "Enter" || event.isComposing) {
      return;
    }
    event.preventDefault();
    const [match] = matching(query() ?? "\0");
    if (match) {
      actions.insert(match.name);
    } else {
      void actions.send();
    }
  });
  const element = make(
    "div",
    { class: "compose" },
    picker,
    make(
      "div",
      { class: "row" },
      button(
        "Emoji",
        () => {
          isPicking = !isPicking;
          actions.updatePicker();
        },
        { class: "icon choose-emoji", icon: "smile" }
      ),
      button("Send a picture", chooseFiles, { class: "icon", icon: "attach" }),
      draft,
      sendButton
    )
  );
  return { element, update: actions.update };
};
