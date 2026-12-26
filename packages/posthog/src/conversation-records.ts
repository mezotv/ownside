import { listOf, numberOf, recordOf, textOf, textsOf } from "./values.js";
import type { Properties } from "./values.js";

/** The project's settings for its support chat. */
export interface ConversationSettings {
  token: string;
  showsWidget: boolean;
  domains: string[];
  color: string | undefined;
  position: string;
  greeting: string | undefined;
  placeholder: string | undefined;
  requireEmail: boolean;
  collectName: boolean;
  formTitle: string | undefined;
  formDescription: string | undefined;
}
export const readConversationSettings = (
  value: Properties
): ConversationSettings => ({
  collectName: value.collectName !== false,
  color: textOf(value.color) || undefined,
  domains: textsOf(value.domains),
  formDescription: textOf(value.identificationFormDescription) || undefined,
  formTitle: textOf(value.identificationFormTitle) || undefined,
  greeting: textOf(value.greetingText) || undefined,
  placeholder: textOf(value.placeholderText) || undefined,
  position: textOf(value.widgetPosition) || "bottom_right",
  requireEmail: value.requireEmail === true,
  showsWidget: value.widgetEnabled === true,
  token: textOf(value.token) ?? "",
});

export interface Ticket {
  id: string;
  status: string;
  unread: number;
  message: string | undefined;
  /** When something last happened in the ticket. */
  time: string | undefined;
}
const readTicket = (value: Properties): Ticket => ({
  id: textOf(value.id) ?? "",
  message: textOf(value.last_message),
  status: textOf(value.status) ?? "",
  time: textOf(value.last_message_at) || textOf(value.created_at),
  unread: numberOf(value.unread_count) ?? 0,
});
export const readTickets = ({ results }: Properties) =>
  listOf(results)
    .map((item) => readTicket(recordOf(item)))
    .filter(({ id }) => id !== "");

export interface Message {
  id: string;
  isVisitor: boolean;
  author: string | undefined;
  time: string | undefined;
  /** The checked record, from which the text is drawn. */
  source: Properties;
}
export const readMessage = (source: Properties): Message => ({
  author: textOf(source.author_name) || undefined,
  id: textOf(source.id) ?? "",
  isVisitor: source.author_type === "customer",
  source,
  time: textOf(source.created_at),
});
