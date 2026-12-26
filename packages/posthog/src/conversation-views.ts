import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";

import { messageContent } from "./conversation-content.js";
import type { Message, Ticket } from "./conversation-records.js";
import { previewOf, statusText, timeAgo } from "./conversation-text.js";

export const textButton = (
  label: string,
  className: string,
  onPress: () => void
) => {
  const button = element("button", { class: className, type: "button" }, label);
  button.addEventListener("click", onPress);
  return button;
};

const renderTicket = (
  { id, message, status, time, unread }: Ticket,
  onSelect: (id: string) => void
) => {
  const button = element(
    "button",
    { class: unread > 0 ? "ticket unread" : "ticket", type: "button" },
    element("strong", {}, previewOf(message)),
    unread > 0 ? element("span", { class: "count" }, String(unread)) : null,
    element(
      "span",
      { class: "detail" },
      element("span", {}, timeAgo(time)),
      element("span", {}, statusText(status))
    )
  );
  button.addEventListener("click", () => onSelect(id));
  return element("li", {}, button);
};
const timeOf = ({ time }: Ticket) => new Date(time ?? 0).getTime() || 0;

interface TicketListActions {
  onCreate: () => void;
  onRestore: () => void;
  onSelect: (id: string) => void;
}
export const renderTickets = (
  tickets: readonly Ticket[],
  isLoading: boolean,
  { onCreate, onRestore, onSelect }: TicketListActions
): Node[] => {
  if (tickets.length > 0) {
    return [
      element(
        "ul",
        { "aria-label": "Conversations", class: "conversations" },
        ...tickets
          .toSorted((first, second) => timeOf(second) - timeOf(first))
          .map((ticket) => renderTicket(ticket, onSelect))
      ),
      element(
        "div",
        { class: "new" },
        textButton("New conversation", "primary", onCreate)
      ),
    ];
  }
  if (isLoading) {
    return [
      element(
        "div",
        { class: "empty", role: "status" },
        "Loading conversations..."
      ),
    ];
  }
  return [
    element(
      "div",
      { class: "empty" },
      element("strong", {}, "No conversations yet"),
      element("p", {}, "Start a new conversation to get help from our team."),
      textButton("Start a conversation", "primary", onCreate),
      textButton("Fetch previous conversations", "plain", onRestore)
    ),
  ];
};

/** The messages of one conversation. New ones are announced as they arrive. */
export const createMessageView = () => {
  const list = element("ol", {
    "aria-label": "Conversation",
    "aria-live": "polite",
    "aria-relevant": "additions",
    class: "log",
    role: "log",
  });
  const shown = new Map<string, { node: HTMLElement; time: HTMLElement }>();
  const draw = (message: Message) => {
    const time = element("div", { class: "meta" });
    const node = element(
      "li",
      { class: message.isVisitor ? "message visitor" : "message agent" },
      message.author && !message.isVisitor
        ? element("div", { class: "author" }, message.author)
        : null,
      element("div", { class: "bubble" }, ...messageContent(message.source)),
      time
    );
    list.append(node);
    return { node, time };
  };
  return {
    element: list,
    /** Draw what is new, and refresh the times. Report whether anything was added. */
    update(messages: readonly Message[]) {
      const kept = new Set(messages.map(({ id }) => id));
      for (const [id, { node }] of shown) {
        if (!kept.has(id)) {
          node.remove();
          shown.delete(id);
        }
      }
      let hasNew = false;
      for (const message of messages) {
        let entry = shown.get(message.id);
        if (!entry) {
          entry = draw(message);
          shown.set(message.id, entry);
          hasNew = true;
        }
        entry.time.textContent = timeAgo(message.time);
      }
      return hasNew;
    },
  };
};

export interface FieldOptions {
  label: string;
  isOptional?: boolean;
  type: "email" | "text";
  autocomplete: string;
  placeholder: string;
  value: string;
}
export interface DetailsForm {
  title: string;
  description: string;
  fields: readonly FieldOptions[];
  submit: string;
  onSubmit: (values: string[]) => void;
}
let sequence = 0;

/** A short form that shows its problem below the last field. */
export const createDetailsForm = ({
  description,
  fields,
  onSubmit,
  submit,
  title,
}: DetailsForm) => {
  sequence += 1;
  const problemId = `ph-conv-problem-${sequence}`;
  const inputs = fields.map(({ autocomplete, placeholder, type, value }) => {
    const input = element("input", { autocomplete, placeholder, type });
    input.value = value;
    return input;
  });
  const problem = element("div", {
    hidden: true,
    id: problemId,
    role: "alert",
  });
  const done = element("div", { hidden: true, role: "status" });
  const button = element(
    "button",
    { class: "primary", type: "submit" },
    submit
  );
  const labels = fields.map(({ isOptional, label }, index) =>
    element(
      "label",
      {},
      element(
        "span",
        {},
        isOptional ? `${label} ` : label,
        isOptional ? element("i", {}, "(optional)") : null
      ),
      inputs[index]
    )
  );
  const form = element(
    "form",
    { class: "form" },
    element("h3", {}, title),
    element("p", {}, description),
    ...labels,
    problem,
    button,
    done
  );
  const last = inputs.at(-1);
  const setProblem = (text = "") => {
    problem.textContent = text;
    problem.hidden = !text;
    last?.toggleAttribute("aria-invalid", Boolean(text));
    if (text) {
      last?.setAttribute("aria-describedby", problemId);
    } else {
      last?.removeAttribute("aria-describedby");
    }
  };
  form.addEventListener("input", () => {
    setProblem();
    done.hidden = true;
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    onSubmit(inputs.map(({ value }) => value.trim()));
  });
  return {
    element: form,
    focus: () => inputs[0]?.focus({ preventScroll: true }),
    setBusy(label?: string) {
      button.disabled = label !== undefined;
      button.textContent = label ?? submit;
      for (const input of inputs) {
        input.disabled = label !== undefined;
      }
    },
    setDone(text: string) {
      done.textContent = text;
      done.hidden = false;
    },
    setProblem,
    setValues(values: readonly string[]) {
      for (const [index, input] of inputs.entries()) {
        input.value = values[index] ?? "";
      }
    },
  };
};
export const line = (className: string, ...children: Child[]) =>
  element("div", { class: className, hidden: true }, ...children);
