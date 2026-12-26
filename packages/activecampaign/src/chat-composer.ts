import type { Answer } from "./chat-api.js";
import type { Builder } from "./dom.js";
import type { ChatLabels } from "./labels.js";
import type { QuestionPart } from "./resources.js";

interface Tools {
  builder: Builder;
  color: string;
  labels: ChatLabels;
}

const createSend = ({ builder, color, labels }: Tools) => {
  const button = builder.make("button", "widget_composer_send", [labels.send]);
  button.type = "submit";
  button.style.backgroundColor = color;
  button.hidden = true;
  return button;
};

interface TextOptions {
  error?: string;
  isValid?: (text: string) => boolean;
  onInput?: (text: string) => void;
  onSend: (text: string) => void;
}

/** A text box that sends on Enter, like the original. */
export const createTextComposer = (tools: Tools, options: TextOptions) => {
  const { builder, labels } = tools;
  const { make } = builder;
  const area = make("textarea", "");
  area.id = "composer-textarea";
  area.rows = 1;
  area.ariaLabel = labels.messageHint;
  area.placeholder = `${labels.messageHint}...`;
  const send = createSend(tools);
  const problem = make("div", "widget_composer_error");
  problem.role = "alert";
  problem.hidden = true;
  const form = make("form", "widget_composer", [area, send, problem]);
  const changed = () => {
    send.hidden = !area.value.trim();
    options.onInput?.(area.value);
  };
  const submit = () => {
    const text = area.value;
    if (!text.trim()) {
      return;
    }
    const valid = options.isValid?.(text) ?? true;
    problem.hidden = valid;
    problem.textContent = valid ? "" : (options.error ?? "");
    area.ariaInvalid = String(!valid);
    if (valid) {
      options.onSend(text);
      area.value = "";
      changed();
    }
  };
  area.addEventListener("input", () => {
    if (area.value.includes("\n")) {
      area.value = area.value.replaceAll("\n", "");
    }
    changed();
  });
  area.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      submit();
    }
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    submit();
  });
  return form;
};

type Reply = (answer: Answer) => void;
type Create = (
  tools: Tools,
  question: QuestionPart,
  reply: Reply
) => HTMLElement;

const isEmail = ({ page }: Builder, text: string) => {
  const input = page.createElement("input");
  input.type = "email";
  input.value = text;
  return input.validity.valid;
};
const createTextAnswer: Create = (tools, question, reply) => {
  const { labels } = tools;
  const errors = new Map([
    ["account", labels.accountError],
    ["email", labels.emailError],
    ["name", labels.nameError],
    ["phone", labels.phoneError],
  ]);
  return createTextComposer(tools, {
    error: errors.get(question.fieldId) ?? "",
    isValid: (text) =>
      question.fieldId !== "email" || isEmail(tools.builder, text),
    onSend: (text) => reply({ response: text }),
  });
};

const createButtons: Create = ({ builder, color }, question, reply) => {
  const { make } = builder;
  const buttons = question.choices.map(({ label, value }) => {
    const button = make("button", "", [label]);
    button.type = "button";
    button.style.backgroundColor = color;
    button.addEventListener("click", () =>
      reply({ displayResponse: label, response: value })
    );
    return button;
  });
  return make("div", "widget_composer", [
    make("div", "widget_composer_buttons", buttons),
  ]);
};

const createCheckboxes: Create = (tools, question, reply) => {
  const { make } = tools.builder;
  const send = createSend(tools);
  // Answers keep the order in which the visitor chose them.
  const chosen = new Map<string, string>();
  const boxes = question.choices.map(({ label, value }) => {
    const input = make("input", "");
    input.type = "checkbox";
    input.name = label;
    input.addEventListener("change", () => {
      if (input.checked) {
        chosen.set(value, label);
      } else {
        chosen.delete(value);
      }
      send.hidden = chosen.size === 0;
    });
    return make("label", "widget_composer_checkbox", [input, " ", label]);
  });
  const form = make("form", "widget_composer checkbox", [...boxes, send]);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (chosen.size > 0) {
      reply({
        displayResponse: [...chosen.values()].join(", "),
        response: [...chosen.keys()].join("||"),
      });
    }
  });
  return form;
};

const dateFormat: Intl.DateTimeFormatOptions = {
  day: "numeric",
  month: "long",
  year: "numeric",
};
const pad = (value: number) => String(value).padStart(2, "0");
const inputDate = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

const createDateInput = ({ builder, labels }: Tools) => {
  const input = builder.make("input", "widget_date_picker");
  input.type = "date";
  input.ariaLabel = labels.chooseDate;
  return input;
};
const createDate: Create = (tools, _question, reply) => {
  const input = createDateInput(tools);
  const now = new Date();
  input.value = inputDate(now);
  const send = createSend(tools);
  send.hidden = false;
  const form = tools.builder.make("form", "widget_composer column", [
    input,
    send,
  ]);
  input.addEventListener("input", () => {
    send.hidden = !input.value;
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (input.value) {
      // An untouched field keeps the current time, as in the original.
      const date =
        input.value === inputDate(now)
          ? now
          : new Date(`${input.value}T00:00:00`);
      reply({
        displayResponse: date.toLocaleString(undefined, dateFormat),
        response: date.toUTCString(),
      });
    }
  });
  return form;
};

const createDateTime: Create = (tools, _question, reply) => {
  const { builder, labels } = tools;
  const { make } = builder;
  const input = createDateInput(tools);
  const hours = make("select", "widget_time_picker", [
    make("option", "", [labels.chooseTime]),
    ...Array.from({ length: 24 }, (_item, hour) => {
      const option = make("option", "", [
        new Date(1970, 0, 1, hour).toLocaleString(undefined, {
          hour: "numeric",
          hour12: true,
          minute: "numeric",
        }),
      ]);
      option.value = pad(hour);
      return option;
    }),
  ]);
  hours.ariaLabel = labels.chooseTime;
  if (hours.options[0]) {
    hours.options[0].value = "";
  }
  const send = createSend(tools);
  const form = make("form", "widget_composer column", [input, hours, send]);
  form.addEventListener("input", () => {
    send.hidden = !input.value || !hours.value;
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (input.value && hours.value) {
      const date = new Date(`${input.value}T${hours.value}:00:00`);
      reply({
        displayResponse: date.toLocaleString(undefined, {
          ...dateFormat,
          hour: "numeric",
          minute: "numeric",
        }),
        response: date.toUTCString(),
      });
    }
  });
  return form;
};

const kinds = new Map<string, Create>([
  ["checkbox", createCheckboxes],
  ["date", createDate],
  ["datetime", createDateTime],
  ["dropdown", createButtons],
  ["listbox", createCheckboxes],
  ["multiselect", createCheckboxes],
  ["none", createButtons],
  ["radio", createButtons],
]);

/** The input that fits a question from a chat automation. It goes away once used. */
export const createAnswer: Create = (tools, question, reply) => {
  const create = kinds.get(question.kind) ?? createTextAnswer;
  const node = create(tools, question, (answer) => {
    node.hidden = true;
    node.replaceChildren();
    reply(answer);
  });
  return node;
};
