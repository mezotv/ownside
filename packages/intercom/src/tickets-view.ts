import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import type { FormField } from "@ownside/widget/form";

import { idOf, rowsOf } from "./data.js";
import type { Services } from "./services.js";
import { button, card, heading, row } from "./ui.js";

const statusOf = (ticket: Fields) =>
  textOf(fieldsOf(ticket.current_status).title);

export const drawTickets = ({ data, labels, navigate }: Services) =>
  data.tickets.length
    ? data.tickets.map((ticket) =>
        row(textOf(ticket.title) ?? "", statusOf(ticket), () =>
          navigate({ id: idOf(ticket.id), view: "ticket" })
        )
      )
    : [element("p", {}, labels.empty)];

const attributeText = (value: Value) =>
  rowsOf(value)
    .map((file) => textOf(file.name) ?? "")
    .join(", ") || (value === null ? "" : idOf(value));

export const drawTicket = (services: Services, ticket: Fields) => {
  const { labels, navigate } = services;
  const chat = idOf(ticket.conversation_id);
  return [
    heading(textOf(ticket.title) ?? ""),
    element(
      "p",
      { class: "powered" },
      [textOf(ticket.ticket_type_name), idOf(ticket.public_ticket_id)]
        .filter(Boolean)
        .join(" · ")
    ),
    card(
      element(
        "ol",
        {},
        ...rowsOf(ticket.status_history ?? ticket.status_list).map((step) =>
          element(
            "li",
            { "aria-current": step.is_current_status ? "step" : undefined },
            element("strong", {}, textOf(step.title)),
            element("p", {}, textOf(step.status_detail))
          )
        )
      )
    ),
    card(
      ...rowsOf(ticket.attributes).flatMap((attribute) => [
        element("strong", {}, textOf(attribute.name)),
        element("p", {}, attributeText(attribute.value)),
      ])
    ),
    ...(chat
      ? [
          button(
            textOf(fieldsOf(ticket.conversation_button).text) ??
              labels.conversation,
            () => navigate({ id: chat, view: "conversation" }),
            "primary"
          ),
        ]
      : []),
  ];
};

const fieldTypes = new Map<string, FormField["type"]>([
  ["boolean", "checkbox"],
  ["decimal", "number"],
  ["float", "number"],
  ["integer", "number"],
  ["list", "select"],
]);

const optionsOf = (value: Value) =>
  rowsOf(Array.isArray(value) ? value : fieldsOf(value).options).map(
    (item) => ({
      label: textOf(item.name) ?? textOf(item.label) ?? idOf(item.id),
      value: idOf(item.id ?? item.value),
    })
  );

/** Describe the fields of a ticket type as form fields. */
export const ticketFields = (attributes: readonly Fields[]): FormField[] =>
  attributes.map((attribute) => {
    const type = textOf(attribute.type) ?? "string";
    const choices = optionsOf(attribute.options);
    const long =
      attribute.identifier === "default_description" ||
      fieldsOf(attribute.options).multiline === true;
    return {
      label: textOf(attribute.name) ?? "",
      name: idOf(attribute.id),
      ...(choices.length
        ? { options: [{ label: "", value: "" }, ...choices] }
        : null),
      required:
        attribute.required === true || attribute.required_to_create === true,
      type: long ? "textarea" : (fieldTypes.get(type) ?? "text"),
    };
  });

/** Convert form text to the value that each ticket attribute stores. */
export const ticketValues = (
  attributes: readonly Fields[],
  values: Record<string, string>
) =>
  attributes.flatMap((attribute) => {
    const id = idOf(attribute.id);
    const text = values[id] ?? "";
    if (!text) {
      return [];
    }
    const convert = () => {
      switch (attribute.type) {
        case "integer": {
          return Math.trunc(Number(text));
        }
        case "decimal":
        case "float": {
          return Number(text);
        }
        case "boolean": {
          return text === "true";
        }
        case "datetime": {
          return new Date(text).toISOString();
        }
        default: {
          return text;
        }
      }
    };
    return [{ descriptor_id: Number(id), value: convert() }];
  });
