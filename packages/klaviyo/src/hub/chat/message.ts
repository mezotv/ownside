import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf, numberOf, textOf } from "@ownside/core/values";

import { idOf } from "../../forms/data.js";
import type { Say } from "../texts.js";

export interface Attachment {
  id: string;
  name: string;
  type: string;
  url: string;
}
export interface Message {
  attachments: Attachment[];
  /** Cards that belong to the message, such as products. */
  components: Fields;
  content: string;
  context: Fields;
  id: number;
  /** Whether the text has marks. */
  isRich: boolean;
  kind: string;
  /** Which robot wrote it. */
  robot: string | undefined;
  sender: string;
  speaker: string | undefined;
}

const readAttachment = (value: Value): Attachment => {
  const { contentType, fileName, id, url } = fieldsOf(value);
  return {
    id: idOf(id),
    name: textOf(fileName) ?? "",
    type: textOf(contentType) ?? "",
    url: textOf(url) ?? "",
  };
};
export const readMessage = (value: Value): Message => {
  const data = fieldsOf(value);
  const context = fieldsOf(data.context);
  return {
    attachments: listOf(data.attachments).map(readAttachment),
    components: fieldsOf(data.components),
    content: textOf(data.content) ?? "",
    context,
    id: numberOf(data.id) ?? 0,
    isRich:
      data.contentType === "text/html" ||
      fieldsOf(context.aiMetadata).isCustomMessageHandoff === true,
    kind: textOf(data.messageType) ?? "text",
    robot: textOf(data.robotType),
    sender: textOf(data.senderIdentityType) ?? "",
    speaker: textOf(data.senderVisibleName) || undefined,
  };
};

export const isOwn = (message: Message | undefined) =>
  message?.sender === "anonymous" || message?.sender === "customer";
export const isPerson = ({ sender }: Message) =>
  sender === "agent" || sender === "third_party_agent";
const shownKinds = new Set(["office_hours", "text", "welcome_message"]);
/** Whether the message shows as a bubble of its sender. */
export const isShown = ({ kind }: Message) => shownKinds.has(kind);

/** Who speaks, to say it before the first message of each speaker. */
export const speakerOf = ({ kind, robot, sender, speaker }: Message) => {
  if (sender === "robot") {
    return robot === "ai_agent" && kind !== "office_hours"
      ? "agent"
      : "machine";
  }
  return sender === "agent" || sender === "third_party_agent"
    ? `${sender} ${speaker ?? ""}`
    : undefined;
};

export const agentName = (settings: Fields) =>
  textOf(settings.agentName)?.trim() || "Kai";

/** The name of the sender beside a message that shows outside of the conversation. */
export const senderName = (
  { robot, sender, speaker }: Message,
  agent: string,
  say: Say
) => {
  if (robot === "ai_agent") {
    return `${agent} • ${say("customerHub.chatMessage.displayName.aiAssistant.label2")}`;
  }
  return (sender === "agent" || sender === "third_party_agent") && speaker
    ? speaker
    : say("customerHub.chatMessage.displayName.automatedMessage");
};

const blocks = "blockquote,br,div,h1,h2,h3,h4,h5,h6,li,p,pre,td,th,tr";

/** Who wrote the last message of a conversation that is not open. */
export const newsSender = (message: Message, agent: string, say: Say) => {
  if (
    message.kind === "office_hours" ||
    message.robot ||
    (message.kind === "welcome_message" && message.robot !== "ai_agent")
  ) {
    return senderName(message, agent, say);
  }
  return isPerson(message) ? message.speaker : undefined;
};

/** The text of a message without its marks. */
export const plainText = ({ content, isRich }: Message) => {
  if (!isRich) {
    return content;
  }
  const { body } = new DOMParser().parseFromString(content, "text/html");
  for (const node of body.querySelectorAll("script,style")) {
    node.remove();
  }
  for (const node of body.querySelectorAll(blocks)) {
    node.before(" ");
    node.after(" ");
  }
  return (body.textContent ?? "").replaceAll(/\s+/gu, " ").trim();
};
