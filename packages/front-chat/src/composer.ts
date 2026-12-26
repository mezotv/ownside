import { element } from "@ownside/widget/dom";

import { askAssistant } from "./assistant.js";
import { write } from "./bot.js";
import { isNumberKey } from "./checks.js";
import { dismissPrivacy, labelsOf, settleThen } from "./context.js";
import type { Context } from "./context.js";
import { noteTyping, sendText } from "./conversation.js";
import { iconButton } from "./icons.js";
import { inputOf } from "./nodes.js";
import type { Part } from "./redraw.js";
import { currentProgress, refreshed } from "./state.js";
import { allowedTypes, sendFile } from "./uploads.js";
import { homePage } from "./wire.js";

type Mode = "assistant" | "bot" | "chat" | "number" | "off";
const tallest = 120;
const pressTime = 250;

const modeOf = ({ state }: Context): Mode => {
  if (state.page.name !== "main") {
    return "off";
  }
  switch (state.phase) {
    case "assistant": {
      return "assistant";
    }
    case "chat": {
      return "chat";
    }
    case "chatbot":
    case "engage": {
      const progress = currentProgress(state);
      const waits =
        progress.status === "idle" &&
        progress.words === undefined &&
        progress.shown > progress.responses.length;
      const input = waits ? inputOf(progress) : undefined;
      if (input?.kind !== "text") {
        return "off";
      }
      return input.number ? "number" : "bot";
    }
    default: {
      return "off";
    }
  }
};

/** A hidden file field with its button. */
export const createAttach = (context: Context) => {
  const field = element("input", {
    "aria-hidden": "true",
    hidden: true,
    tabindex: -1,
    type: "file",
  });
  const button = iconButton({
    className: "fc-attach",
    label: "Add Attachment",
    name: "attach",
    onClick: () => field.click(),
  });
  const node = element("div", { class: "fc-attach-box" }, field, button);
  field.addEventListener("change", () => {
    const [file] = field.files ?? [];
    if (file) {
      void sendFile(context, file);
    }
    field.value = "";
  });
  return {
    draw() {
      const types = allowedTypes(context);
      node.hidden = !types.length;
      field.accept = types.join(",");
    },
    node,
  };
};

export const createFooter = (context: Context): Part => {
  const node = element("div", { class: "fc-powered" });
  const link = element("a", {
    href: homePage,
    rel: "noopener",
    target: "_blank",
  });
  let last = "";
  return {
    draw() {
      const { settings } = context.state;
      const labels = labelsOf(context);
      const fresh = refreshed(context.state);
      node.hidden = !settings?.poweredBy;
      const text = fresh ? `${labels.poweredBy} Front` : labels.poweredBy;
      if (text !== last) {
        last = text;
        link.textContent = fresh ? text : "Front";
        node.replaceChildren(...(fresh ? [link] : [`${text} `, link]));
      }
    },
    node,
  };
};

/** Where the visitor writes. It stays mounted, so that a draft survives. */
export const createComposer = (
  context: Context,
  required: () => boolean
): Part & { focus: () => void } => {
  const attach = createAttach(context);
  const footer = createFooter(context);
  const text = element("textarea", { class: "fc-draft", rows: 1 });
  const number = element("input", {
    class: "fc-draft",
    inputmode: "numeric",
    placeholder: "Type a number",
    type: "text",
  });
  const box = element("div", { class: "fc-box" });
  const row = element("div", { class: "fc-row-write" }, attach.node, box);
  const node = element("div", { class: "fc-composer" }, row, footer.node);
  let mode: Mode = "off";
  const size = () => {
    // The text child is the value that a reset of the field returns to.
    text.defaultValue = text.value;
    text.style.height = "auto";
    if (text.scrollHeight) {
      text.style.height = `${Math.min(tallest, text.scrollHeight)}px`;
    }
    node.classList.toggle("fc-writing", Boolean(text.value || number.value));
  };
  const submit = () => {
    const field = mode === "number" ? number : text;
    const value = field.value.trim();
    const { busy, done } = context.state.assistant;
    if (!value || (mode === "assistant" && (busy || done))) {
      return;
    }
    field.value = "";
    size();
    if (mode !== "number") {
      noteTyping(context);
    }
    if (refreshed(context.state)) {
      dismissPrivacy(context);
    }
    switch (mode) {
      case "assistant": {
        void askAssistant(context, value);
        break;
      }
      case "chat": {
        void sendText(context, value);
        break;
      }
      default: {
        void write(context, value);
      }
    }
  };
  const send = iconButton({
    className: "fc-send",
    label: "Send Message",
    name: "send",
    onClick: submit,
  });
  box.append(text, number);
  text.addEventListener("input", () => {
    size();
    node.classList.add("fc-pressed");
    settleThen(context, "pressed", pressTime, () =>
      node.classList.remove("fc-pressed")
    );
    noteTyping(context);
  });
  text.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      submit();
    }
  });
  number.addEventListener("input", size);
  number.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      submit();
    } else if (!isNumberKey(event.key) && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
    }
  });
  for (const name of ["drop", "paste"]) {
    number.addEventListener(name, (event) => event.preventDefault());
  }
  const focus = () => {
    if (mode !== "off") {
      (mode === "number" ? number : text).focus({ preventScroll: true });
    }
  };
  return {
    draw() {
      const next = required() ? "off" : modeOf(context);
      const labels = labelsOf(context);
      const changed = next !== mode;
      mode = next;
      node.hidden = mode === "off";
      if (mode === "off") {
        send.remove();
      } else if (!send.parentNode) {
        box.append(send);
      }
      attach.draw();
      if (mode !== "chat") {
        attach.node.hidden = true;
      }
      footer.draw();
      const placeholder =
        mode === "chat" ? labels.typeMessage : labels.typeResponse;
      if (text.placeholder !== placeholder) {
        text.placeholder = placeholder;
        text.setAttribute("aria-label", placeholder);
      }
      text.hidden = mode === "number";
      number.hidden = mode !== "number";
      if (changed) {
        size();
        focus();
      }
    },
    focus,
    node,
  };
};
