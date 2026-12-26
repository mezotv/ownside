import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";
import { listOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Core } from "./core.js";
import type { Metadata } from "./metadata.js";
import { messageOf } from "./records.js";
import type { Conversation, Message, Question } from "./records.js";
import { mergeMessages, nextTime, unreadMessages } from "./state.js";
import { temporaryId } from "./wire.js";

const typingLimit = 10_000;
const activityDelay = 1000;
export const uploadLimit = 50 * 1024 * 1024;

export interface Outgoing {
  type: "text" | "formResponse";
  text?: string | undefined;
  payload?: string | undefined;
  fields?: Fields[] | undefined;
  quotedMessageId?: string | undefined;
  metadata?: Fields | undefined;
}

/** Put the parts of a message in the order that the service expects. */
const ordered = ({
  fields,
  metadata,
  payload,
  quotedMessageId,
  text,
  type,
}: Outgoing): Fields => ({
  type,
  ...(text !== undefined && { text }),
  ...(fields && { fields }),
  ...(quotedMessageId !== undefined && { quotedMessageId }),
  ...(payload !== undefined && { payload }),
  ...(metadata && { metadata }),
});

const draft = (
  conversation: Conversation,
  extra: Partial<Message>
): Message => ({
  actions: [],
  answers: [],
  automated: false,
  blocksComposer: false,
  id: temporaryId(),
  items: [],
  metadata: {},
  mine: true,
  name: "",
  questions: [],
  received: nextTime(conversation),
  references: [],
  role: "appUser",
  source: { type: "web" },
  state: "sending",
  submitted: false,
  text: "",
  type: "text",
  ...extra,
});

const readUpTo = (conversation: Conversation, time: number) => {
  conversation.lastRead = time;
  conversation.waiting = 0;
  conversation.unreadCount = 0;
  conversation.lastUpdatedAt = time;
};

/** Send what the visitor writes, and tell the service what they do. */
export const createTalk = (core: Core, metadata: Metadata) => {
  const { analytics, identity, rest, state } = core;
  let stopTyping: (() => void) | undefined;
  /** Activities that wait for a quiet second, by conversation. */
  const waiting = new Map<string, () => void>();
  const outgoing = new Map<string, Outgoing | File>();

  const author = () =>
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    ({
      role: "appUser",
      appUserId: state.credentials.userId,
      sessionId: identity.sessionId,
      client: identity.describe(),
    });
  const observer = () =>
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    ({
      role: "appUser",
      appUserId: state.credentials.userId,
      client: identity.describe(),
    });
  const report = (id: string, activity: Fields) => {
    void quietly(
      rest.send({
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        body: { author: observer(), activity },
        method: "POST",
        path: `/conversations/${id}/activity`,
      })
    );
  };
  const reportSoon = (id: string, activity: Fields) => {
    const key = `${id}:${textOf(activity.type)}`;
    waiting.get(key)?.();
    waiting.set(
      key,
      later(core.visit(), activityDelay, () => {
        waiting.delete(key);
        report(id, activity);
      })
    );
  };

  const settle = (
    conversation: Conversation,
    local: Message,
    confirmed: Partial<Message> & { id: string }
  ) => {
    outgoing.delete(local.id);
    const index = conversation.messages.indexOf(local);
    if (index !== -1) {
      const seen = conversation.messages.some(({ id }) => id === confirmed.id);
      conversation.messages.splice(
        index,
        1,
        // The realtime service may have been faster.
        ...(seen
          ? []
          : [
              {
                ...local,
                ...confirmed,
                received: local.received,
                state: undefined,
              },
            ])
      );
    }
  };
  const fail = (local: Message) => {
    local.state = "failed";
    core.changed();
  };

  /** Post a message and return the one that the service kept. */
  const deliver = async (conversation: Conversation, content: Outgoing) => {
    await metadata.sync(conversation);
    const { data } = await rest.send({
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      body: {
        message: { ...ordered(content), role: "appUser" },
        author: author(),
      },
      method: "POST",
      path: `/conversations/${conversation.id}/messages`,
    });
    const [first] = listOf(data.messages);
    const confirmed = messageOf(first);
    if (!confirmed) {
      throw new Error("Message send failed");
    }
    return confirmed;
  };
  const transmit = async (
    conversation: Conversation,
    local: Message,
    content: Outgoing
  ) => {
    outgoing.set(local.id, content);
    try {
      const confirmed = await deliver(conversation, content);
      readUpTo(conversation, confirmed.received);
      settle(conversation, local, confirmed);
      core.changed();
      return confirmed;
    } catch (error) {
      fail(local);
      throw error;
    }
  };
  const announceFirst = (conversation: Conversation, source: string) => {
    if (!conversation.messages.some(({ mine }) => mine)) {
      analytics.usage("firstMessageSent", { source });
    }
  };
  /** Show a message at once and send it. Rejects when the service refuses. */
  const send = async (
    conversation: Conversation,
    content: Outgoing,
    source = "inputField"
  ) => {
    stopTyping?.();
    stopTyping = undefined;
    const first = draft(conversation, {
      answerTo: content.quotedMessageId,
      answers: listOf(content.fields).flatMap((field) => {
        const answer = messageOf({ _id: "answer", fields: [field] });
        return answer?.answers ?? [];
      }),
      metadata: content.metadata ?? {},
      text: content.text ?? "",
      type: content.type,
    });
    const local = core.hooks.beforeSend?.(first, conversation.id) ?? first;
    announceFirst(conversation, source);
    mergeMessages(conversation, [local]);
    core.changed();
    return await transmit(conversation, local, {
      ...content,
      ...(content.type === "text" && { metadata: local.metadata }),
    });
  };

  const uploadOnce = async (conversation: Conversation, local: Message) => {
    const { file } = local;
    if (!file) {
      return local.id;
    }
    const form = new FormData();
    const { appUserId, client, role, sessionId } = author();
    form.append(
      "author",
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      JSON.stringify({ role, appUserId, client, sessionId })
    );
    const details = {
      ...(local.text && { text: local.text }),
      ...(Object.keys(local.metadata).length > 0 && {
        metadata: local.metadata,
      }),
    };
    form.append("message", JSON.stringify(details));
    form.append("source", file, file.name);
    try {
      await metadata.sync(conversation);
      const { data } = await rest.send({
        form,
        method: "POST",
        path: `/conversations/${conversation.id}/files`,
      });
      // The time of an upload is unknown until the realtime service reports it.
      conversation.lastRead = undefined;
      const id = textOf(data.messageId) ?? local.id;
      settle(conversation, local, { id });
      core.changed();
      return id;
    } catch (error) {
      fail(local);
      throw error;
    }
  };

  return {
    delivered(id: string, messageId: string) {
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      reportSoon(id, { type: "message:delivery", messageId });
    },
    /** The visitor looked at the conversation. */
    markRead(conversation: Conversation) {
      const last = unreadMessages(conversation).at(-1);
      conversation.lastRead = last?.received ?? Date.now() / 1000;
      conversation.waiting = 0;
      conversation.unreadCount = 0;
      reportSoon(conversation.id, { type: "conversation:read" });
    },
    async postback(id: string, actionId: string) {
      await rest.send({
        body: { author: author(), postback: { actionId } },
        method: "POST",
        path: `/conversations/${id}/postback`,
      });
    },
    async referral(id: string, signed: string) {
      await rest.send({
        body: {
          author: author(),
          intent: "proactiveMessaging",
          signedCampaignData: signed,
        },
        method: "POST",
        path: `/conversations/${id}/referral`,
      });
    },
    async retry(conversation: Conversation, local: Message) {
      const content = outgoing.get(local.id);
      local.state = "sending";
      core.changed();
      if (local.file) {
        await uploadOnce(conversation, local);
      } else if (content && !(content instanceof File)) {
        await transmit(conversation, local, content);
      }
    },
    send,
    async sendForm(
      conversation: Conversation,
      form: Message,
      answers: ReadonlyMap<string, string>
    ) {
      const fieldOf = ({ label, name, options, type }: Question): Fields => {
        const value = answers.get(name) ?? "";
        const choice = options.find((option) => option.name === value);
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        return {
          type,
          name,
          label,
          ...(type === "select"
            ? { select: choice ? [{ ...choice }] : [] }
            : { [type]: value }),
        };
      };
      // The form itself shows the answers, so no message joins the list.
      await deliver(conversation, {
        fields: form.questions.map(fieldOf),
        quotedMessageId: form.id,
        type: "formResponse",
      });
      form.answers = form.questions.map(({ label, name, options }) => {
        const value = answers.get(name) ?? "";
        const choice = options.find((option) => option.name === value);
        return { label, value: choice?.label ?? value };
      });
      form.submitted = true;
      form.blocksComposer = false;
      core.changed();
    },
    typing(id: string) {
      if (!stopTyping) {
        report(id, { type: "typing:start" });
      }
      stopTyping?.();
      stopTyping = later(core.visit(), typingLimit, () => {
        stopTyping = undefined;
        report(id, { type: "typing:stop" });
      });
    },
    async upload(
      conversation: Conversation,
      file: File,
      extra: { metadata?: Fields; text?: string } = {}
    ) {
      const { type } = file;
      const local = draft(conversation, {
        file,
        media: { name: file.name, size: file.size, type, url: "" },
        metadata: extra.metadata ?? {},
        text: extra.text ?? "",
        type: type.startsWith("image/") ? "image" : "file",
      });
      const allowed = core.hooks.beforeSend?.(local, conversation.id) ?? local;
      announceFirst(conversation, "inputField");
      mergeMessages(conversation, [allowed]);
      core.changed();
      return await uploadOnce(conversation, allowed);
    },
    async webviewContext(id: string, messageId: string) {
      const { data } = await rest.send({
        path: `/conversations/${id}/messages/${messageId}/webviewcontext`,
      });
      return data;
    },
  };
};
export type Talk = ReturnType<typeof createTalk>;
