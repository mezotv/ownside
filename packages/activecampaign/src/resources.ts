import {
  fieldsOf,
  isFields,
  isText,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

interface PartBase {
  id: string;
}
export interface TextPart extends PartBase {
  remote?: string | undefined;
  text?: string | undefined;
  type: "text";
}
export interface FormField {
  id: string;
  required: boolean;
  response: string;
}
export interface FormPart extends PartBase {
  answered: boolean;
  fields: FormField[];
  hidesComposer: boolean;
  submitting: boolean;
  type: "form";
}
export interface Choice {
  label: string;
  value: string;
}
export interface QuestionPart extends PartBase {
  answer: string;
  answered: boolean;
  choices: Choice[];
  fieldId: string;
  kind: string;
  question: string;
  type: "question";
}
export type Part = FormPart | QuestionPart | TextPart;
export interface Sender {
  id: string;
  type: string;
}
export interface Message {
  createdAt: number;
  id: string;
  parts: Part[];
  position: number;
  sender: Sender;
}
export interface Hours {
  day: string;
  end: string;
  start: string;
}
export interface Settings {
  agentsOnline: number;
  bio: string;
  branding: boolean;
  color: string;
  enabled: boolean;
  hours: Hours[];
  logo: string;
  name: string;
  offlineIndicator: boolean;
  rule: string;
  side: "left" | "right";
  timezone: string;
}
export interface Conversation {
  id: string;
  unread: number;
}
export interface Welcome {
  background: string;
  body: string;
  color: string;
  id: string;
  layout: string;
  radius: number;
  title: string;
}

const camelize = (name: string) =>
  name.replaceAll(/[-_\s]+(?<letter>\w)/gu, (_match, letter: string) =>
    letter.toUpperCase()
  );
const camelizeKeys = (value: Value): Value => {
  if (Array.isArray(value)) {
    return value.map(camelizeKeys);
  }
  return isFields(value)
    ? Object.fromEntries(
        Object.entries(value).map(([name, item]) => [
          camelize(name),
          camelizeKeys(item),
        ])
      )
    : value;
};

export interface Resource {
  fields: Fields;
  id: string;
  sender: Sender;
  type: string;
}
/** IDs arrive as text or numbers. */
const identifier = (value: Value) =>
  textOf(value) ?? numberOf(value)?.toString() ?? "";

export const readResource = (value: Value): Resource | undefined => {
  const resource = fieldsOf(value);
  const id = identifier(resource.id);
  if (!id) {
    return;
  }
  const sender = fieldsOf(
    fieldsOf(fieldsOf(resource.relationships).sender).data
  );
  return {
    fields: fieldsOf(camelizeKeys(resource.attributes)),
    id,
    sender: { id: identifier(sender.id), type: textOf(sender.type) ?? "" },
    type: textOf(resource.type) ?? "",
  };
};
export const readResources = (value: Value) =>
  listOf(value).flatMap((item) => readResource(item) ?? []);

const readPart = (value: Value): Part[] => {
  const part = fieldsOf(value);
  const properties = fieldsOf(part.properties);
  const id = identifier(part.id);
  const answered = Boolean(properties.hasResponse);
  const options = listOf(properties.options).map(fieldsOf);
  if (part.type === "text") {
    return [
      {
        id,
        remote: textOf(properties.downloadUrl),
        text: textOf(properties.text),
        type: "text",
      },
    ];
  }
  if (part.type === "form") {
    return [
      {
        answered,
        fields: options.map((field) => ({
          id: identifier(field.id),
          required: Boolean(field.required),
          response: textOf(field.response) ?? "",
        })),
        hidesComposer: Boolean(properties.hideComposer),
        id,
        submitting: Boolean(properties.isSubmitting),
        type: "form",
      },
    ];
  }
  if (part.type === "question") {
    return [
      {
        answer: textOf(properties.displayResponse) ?? "",
        answered,
        choices: options.map((choice) => ({
          label: textOf(choice.label) ?? "",
          value: identifier(choice.value),
        })),
        fieldId: textOf(properties.fieldId) ?? "",
        id,
        kind: textOf(properties.fieldType) ?? "",
        question: textOf(properties.question) ?? "",
        type: "question",
      },
    ];
  }
  return [];
};

export const readMessage = ({ fields, id, sender }: Resource): Message => ({
  createdAt: Date.parse(textOf(fields.createdAt) ?? "") || 0,
  id,
  parts: listOf(fields.parts).flatMap(readPart),
  position: numberOf(fields.position) ?? 0,
  sender,
});

export const readConversation = ({ fields, id }: Resource): Conversation => ({
  id,
  unread: numberOf(fields.visitorUnreadCount) ?? 0,
});

export const readSettings = ({ fields }: Resource): Settings => {
  const site = fieldsOf(fieldsOf(fields.channels).site);
  const rule = textOf(site.visibilityRule) || "always_on";
  const rules = fieldsOf(site.visibilityConfig);
  const config = fieldsOf(
    new Map([
      ["business_hours", rules.businessHours],
      ["online_agents", rules.onlineAgents],
    ]).get(rule)
  );
  return {
    agentsOnline: numberOf(fields.agentsOnline) ?? 0,
    bio: textOf(site.companyBio) ?? "",
    branding: Boolean(site.branding) && !fields.isReseller,
    color: (textOf(site.bubbleColor) || "f2f2f2").replace("#", ""),
    enabled: Boolean(fields.enabled) && Boolean(site.enabled),
    hours: listOf(config.hours)
      .map(fieldsOf)
      .map(({ day, end, start }) => ({
        day: textOf(day) ?? "",
        end: textOf(end) ?? "",
        start: textOf(start) ?? "",
      })),
    logo: textOf(site.companyLogo) ?? "",
    name: textOf(site.companyName) ?? "",
    offlineIndicator: Boolean(config.offlineIndicator),
    rule,
    side: site.bubblePosition === "bottom-left-corner" ? "left" : "right",
    timezone: textOf(config.timezone) ?? "UTC",
  };
};

export const readWelcome = ({ fields, id }: Resource): Welcome => {
  const style = fieldsOf(fields.style);
  return {
    background: textOf(style.backgroundColor) ?? "",
    body: textOf(fields.body) ?? "",
    color: textOf(style.textColor) ?? "",
    id,
    layout: textOf(fields.layout) ?? "",
    radius: Number(style.cornerRadius) || 0,
    title: textOf(fields.title) ?? "",
  };
};

export const isRemote = (part: Part | undefined): part is TextPart =>
  part?.type === "text" && part.text === undefined && isText(part.remote);
