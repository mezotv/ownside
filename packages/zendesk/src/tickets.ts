import {
  fieldsOf,
  isFlag,
  isPresent,
  listOf,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Core } from "./core.js";
import { bodyOf } from "./wire.js";

/** The number that tickets carry when they come from the web widget. */
const channelId = 48;
const subjectLength = 50;
export const fileLimit = 5;

export interface TicketField {
  id: number;
  label: string;
  hint: string;
  type: string;
  required: boolean;
  options: { label: string; value: string }[];
  value: string;
}
interface Condition {
  parent: number;
  value: string;
  children: Map<number, boolean>;
}
export interface TicketForm {
  /** Undefined for the plain contact form. */
  id?: number | undefined;
  name: string;
  fields: TicketField[];
  conditions: Condition[];
}
export interface TicketAnswers {
  email: string;
  name: string;
  subject: string;
  description: string;
  values: ReadonlyMap<number, string>;
  uploads: readonly string[];
}

const optionsOf = (value: Value) =>
  listOf(value)
    .map(fieldsOf)
    .map((option) => ({
      chosen: option.default === true,
      label: (textOf(option.name) ?? "").split("::").join(" › "),
      value: textOf(option.value) ?? "",
    }));
const fieldOf = (value: Value): TicketField | undefined => {
  const data = fieldsOf(value);
  const id = numberOf(data.id);
  if (id === undefined || data.visible_in_portal === false) {
    return;
  }
  const options = optionsOf(data.custom_field_options);
  return {
    hint: textOf(data.description) ?? "",
    id,
    label: textOf(data.title_in_portal) ?? textOf(data.title) ?? "",
    options,
    required: data.required_in_portal === true,
    type: textOf(data.type) ?? "text",
    value: options.find(({ chosen }) => chosen)?.value ?? "",
  };
};
const conditionOf = (value: Value): Condition => {
  const data = fieldsOf(value);
  return {
    children: new Map(
      listOf(data.child_fields)
        .map(fieldsOf)
        .map((child) => [numberOf(child.id) ?? 0, child.is_required === true])
    ),
    parent: numberOf(data.parent_field_id) ?? 0,
    value: isFlag(data.value) ? String(data.value) : (textOf(data.value) ?? ""),
  };
};
const formsOf = (reply: Fields): TicketForm[] => {
  const known = new Map(
    listOf(reply.ticket_fields)
      .map(fieldOf)
      .filter(isPresent)
      .map((field) => [field.id, field])
  );
  return listOf(reply.ticket_forms)
    .map(fieldsOf)
    .map((form) => ({
      conditions: listOf(form.end_user_conditions).map(conditionOf),
      fields: listOf(form.ticket_field_ids)
        .map((id) => known.get(numberOf(id) ?? 0))
        .filter(isPresent),
      id: numberOf(form.id),
      name: textOf(form.display_name) ?? textOf(form.name) ?? "",
    }));
};

/** Return the fields that the answers so far call for. */
export const visibleFields = (
  { conditions, fields }: TicketForm,
  values: ReadonlyMap<number, string>
) => {
  const dependent = new Set(
    conditions.flatMap(({ children }) => [...children.keys()])
  );
  const shown = new Set<number>();
  const required = new Set<number>();
  // A child can be the parent of the next field, so parents come first.
  for (const { id } of fields) {
    if (!dependent.has(id)) {
      shown.add(id);
    }
  }
  let size = -1;
  while (size !== shown.size) {
    ({ size } = shown);
    for (const { children, parent, value } of conditions) {
      if (shown.has(parent) && (values.get(parent) ?? "") === value) {
        for (const [child, needed] of children) {
          shown.add(child);
          if (needed) {
            required.add(child);
          }
        }
      }
    }
  }
  return fields
    .filter(({ id }) => shown.has(id))
    .map((field) => ({
      ...field,
      required:
        required.has(field.id) || (field.required && !dependent.has(field.id)),
    }));
};

const shorten = (text: string) =>
  text.length > subjectLength ? `${text.slice(0, subjectLength)}...` : text;
/** Make a name from an email address, for accounts that do not ask for one. */
const nameFrom = (email: string) =>
  (email.split("@")[0] ?? "")
    .split(/[._+-]+/u)
    .filter(Boolean)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(" ");

/** Forms that make a support ticket instead of a conversation. */
export const createTickets = (core: Core, contactName: string) => {
  const { config, signal } = core;
  const base = `https://${config.host}/api/v2`;
  const contact: TicketForm = { conditions: [], fields: [], name: contactName };
  return {
    async load(): Promise<TicketForm[]> {
      if (config.forms.kind !== "ticketForm") {
        return [contact];
      }
      const url = new URL(`${base}/ticket_forms/show_many.json`);
      url.search = new URLSearchParams({
        active: "true",
        associated_to_brand: "true",
        end_user_visible: "true",
        include: "ticket_fields",
        locale: core.locale(),
      }).toString();
      try {
        const response = await fetch(url, { signal });
        const forms = response.ok
          ? formsOf(parseFields(await bodyOf(response, signal)) ?? {})
          : [];
        return forms.length ? forms : [contact];
      } catch {
        return [contact];
      }
    },
    async submit(form: TicketForm, answers: TicketAnswers) {
      const { description, email, name, subject, uploads, values } = answers;
      const response = await fetch(`${base}/requests`, {
        body: JSON.stringify({
          // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
          request: {
            subject: subject || shorten(description),
            tags: ["web_widget"],
            via_id: channelId,
            comment: { body: description, uploads },
            // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
            requester: {
              name: name || nameFrom(email),
              email,
              locale_id: 1,
              locale: core.locale(),
            },
            ticket_form_id: form.id ?? null,
            custom_fields: visibleFields(form, values)
              .filter(({ id }) => values.get(id))
              .map(({ id }) => ({ id, value: values.get(id) })),
          },
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
        signal,
      });
      if (!response.ok) {
        throw new Error(`Zendesk answered with status ${response.status}`);
      }
    },
    /** Send a file and return the token that a ticket refers to. */
    async upload(file: File) {
      const url = new URL(`${base}/uploads`);
      url.searchParams.set("filename", file.name);
      url.searchParams.set("via_id", String(channelId));
      const body = new FormData();
      body.append("uploaded_data", file, file.name);
      const response = await fetch(url, { body, method: "POST", signal });
      const reply = parseFields(await bodyOf(response, signal));
      const token = textOf(fieldsOf(reply?.upload).token);
      if (!response.ok || !token) {
        throw new Error("The file was not stored");
      }
      return token;
    },
  };
};
export type Tickets = ReturnType<typeof createTickets>;
