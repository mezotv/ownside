import { fieldsOf, numberOf, textOf } from "@ownside/core/values";

import type { FrontChatLabels } from "./labels.js";
import { isDrawn } from "./messages.js";
import type { Message } from "./messages.js";
import { botMessages, readReferences } from "./nodes.js";
import { botName } from "./state.js";
import type { Assistant, State } from "./state.js";

const assistantMessages = ({ answers, name }: Assistant): Message[] =>
  answers.flatMap((value) => {
    const { content, id, references, timestamp, type } = fieldsOf(value);
    const text = textOf(content);
    if (!text || (type !== "ASSISTANT" && type !== "USER")) {
      return [];
    }
    const inbound = type === "ASSISTANT";
    const sources = readReferences(references);
    return [
      {
        attachments: [],
        author: {
          id: inbound ? "assistant" : "visitor",
          name: inbound ? name : "",
        },
        body: text,
        bot: inbound,
        delivery: "sent" as const,
        ...(sources.length > 0 && {
          generated: { asks: false, references: sources },
        }),
        id: String(id),
        inbound,
        markdown: inbound,
        time: numberOf(timestamp) ?? Date.now(),
      },
    ];
  });

/** Everything in the thread, in the order in which it is drawn. */
export const timelineOf = (state: State, labels: FrontChatLabels) => {
  const steps = [state.engage, state.chatbot].flatMap((progress) =>
    botMessages(progress, {
      bot: botName(state, labels.bot, progress),
      labels,
    })
  );
  return [
    ...assistantMessages(state.assistant),
    ...steps,
    ...state.thread.messages,
  ].filter(isDrawn);
};

/** A message with files becomes one item for the text and one for each file. */
const itemsOf = (message: Message): Message[] =>
  message.attachments.length
    ? [
        ...(message.body ? [{ ...message, attachments: [] }] : []),
        ...message.attachments.map((file, index) => ({
          ...message,
          attachments: [file],
          body: "",
          html: "",
          id: `${message.id}-file-${index}`,
        })),
      ]
    : [message];

const isSameSide = (before: Message | undefined, after: Message) =>
  before !== undefined &&
  before.inbound === after.inbound &&
  (before.author.id === after.author.id ||
    (before.author.name !== "" && before.author.name === after.author.name));

/** Join neighbours of one author, so that they share a picture and a time. */
export const groupMessages = (messages: readonly Message[]) => {
  const groups: Message[][] = [];
  for (const [index, message] of messages.entries()) {
    const items = itemsOf(message);
    const group = groups.at(-1);
    if (group && isSameSide(messages[index - 1], message)) {
      group.push(...items);
    } else {
      groups.push(items);
    }
  }
  return groups;
};
