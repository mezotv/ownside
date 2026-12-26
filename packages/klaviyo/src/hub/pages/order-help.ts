import type { Fields } from "@ownside/core/values";
import { fieldsOf, listOf, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { idOf } from "../../forms/data.js";
import { snakeCase } from "../client.js";
import type { PageContext } from "../context.js";
import { box, button, heading } from "../parts.js";
import { quietly } from "../quietly.js";
import { holding } from "./kit.js";
import { buildLine } from "./lines.js";
import { presentLines } from "./tracking.js";

const issues = [
  ["missingItem", "missing_item"],
  ["incorrectItem", "incorrect_item"],
  ["neverDelivered", "never_delivered"],
  ["other", "other"],
] as const;
const longestNote = 1000;

/** Without an order there is nothing to help with. */
const leave = ({ hub }: PageContext) => {
  queueMicrotask(() => hub.replace("/orders"));
  return box("");
};

/** What is wrong with the order? */
export const buildIssue = (context: PageContext) => {
  const { data, hub } = context;
  const order = fieldsOf(data.order);
  if (!order.id) {
    return leave(context);
  }
  return box(
    "k-help",
    heading(
      2,
      hub.say("customerHub.orderHelp.issueType.question", {
        orderNumber: idOf(order.id),
      })
    ),
    box(
      "k-help-choices",
      ...issues.map(([name, issue]) =>
        button(hub.say(`customerHub.orderHelp.issueType.${name}`), {
          isFull: true,
          onClick: () => hub.go("/orderHelp-items", { issue, order }),
          variant: "secondary",
        })
      )
    )
  );
};

/** Tell the store, which answers in the chat. */
const send = async (
  { hub, signal }: PageContext,
  {
    issue,
    lines,
    note,
    order,
  }: {
    issue: string;
    lines: Fields[];
    note: string;
    order: Fields;
  }
) => {
  await hub.client.askAsMember("help-request", {
    body: fieldsOf(
      snakeCase({
        issueDescription: note,
        issueType: issue,
        lineItems: lines,
        orderId: order.id,
        productIds: lines.map(({ id }) => id),
      })
    ),
    method: "POST",
    service: "chat",
  });
  if (!signal.aborted) {
    hub.chat.drop();
    hub.go("/chat");
  }
};

const describe = (
  { hub }: PageContext,
  issue: string,
  count: number
): string => {
  const name = issues.find(([, value]) => value === issue)?.[0];
  switch (name) {
    case "incorrectItem":
    case "missingItem": {
      return count > 1
        ? hub.say(`customerHub.orderHelp.customerResponse.${name}s`, { count })
        : hub.say(`customerHub.orderHelp.customerResponse.${name}`);
    }
    case "neverDelivered": {
      return count > 1
        ? hub.say(
            "customerHub.orderHelp.customerResponse.neverDeliveredItems",
            {
              count,
            }
          )
        : hub.say("customerHub.orderHelp.customerResponse.neverDelivered");
    }
    default: {
      return "";
    }
  }
};

/** Which articles of the order is it about? */
export const buildItems = (context: PageContext) => {
  const { data, hub, signal } = context;
  const order = fieldsOf(data.order);
  const issue = textOf(data.issue) ?? "other";
  if (!order.id) {
    return leave(context);
  }
  const chosen = new Set<Fields>();
  const next = button(hub.say("customerHub.orderHelp.items.continue"), {
    disabled: true,
    isFull: true,
    onClick: () => {
      const lines = [...chosen];
      if (issue === "other") {
        hub.go("/orderHelp-form", { issue, lineItems: lines, order });
        return;
      }
      void quietly(
        holding(next, signal, () =>
          send(context, {
            issue,
            lines,
            note: describe(context, issue, lines.length),
            order,
          })
        )
      );
    },
  });
  const rows = presentLines(order).map((line) => {
    const id = `orderHelp-item-${idOf(line.id)}`;
    const input = element("input", {
      class: "k-help-check",
      id,
      type: "checkbox",
    });
    input.addEventListener("change", () => {
      if (input.checked) {
        chosen.add(line);
      } else {
        chosen.delete(line);
      }
      next.toggleAttribute("disabled", chosen.size === 0);
    });
    return element(
      "li",
      {},
      element(
        "label",
        { class: "k-help-line", for: id },
        input,
        buildLine(context, line)
      )
    );
  });
  return box(
    "k-help k-help-items",
    heading(2, hub.say("customerHub.orderHelp.items.question")),
    element("ul", { class: "k-help-list" }, ...rows),
    next
  );
};

/** What else should the store know? */
export const buildNote = (context: PageContext) => {
  const { data, hub, signal } = context;
  const order = fieldsOf(data.order);
  if (!order.id) {
    return leave(context);
  }
  const lines = listOf(data.lineItems).map(fieldsOf);
  const note = element("textarea", {
    class: "k-help-note",
    maxlength: longestNote,
    placeholder: hub.say("customerHub.orderHelp.form.descriptionPrompt"),
  });
  const submit = button(hub.say("customerHub.orderHelp.form.send"), {
    isFull: true,
    onClick: () => {
      void quietly(
        holding(submit, signal, () =>
          send(context, {
            issue: textOf(data.issue) ?? "other",
            lines,
            note: note.value,
            order,
          })
        )
      );
    },
    variant: "secondary",
  });
  return box(
    "k-help k-help-form",
    heading(2, hub.say("customerHub.orderHelp.form.question")),
    element(
      "ul",
      { class: "k-help-list" },
      ...lines.map((line) => element("li", {}, buildLine(context, line)))
    ),
    note,
    submit
  );
};
