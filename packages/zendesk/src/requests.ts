import { quietly } from "@ownside/core/async";
import {
  fieldsOf,
  isFields,
  isText,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Messenger } from "./messenger.js";
import { isMetadata } from "./metadata.js";
import { summaryOf } from "./records.js";
import type { Conversation } from "./records.js";
import { findConversation } from "./state.js";
import { uploadLimit } from "./talk.js";
import type { NewConversation } from "./visitor.js";

/** Answer a page command with an error, a value, or null for success. */
export type Answer = (error: Fields | null, value?: Value) => void;

const errorOf = (type: string, reason: string, message: string): Fields =>
  // oxlint-disable-next-line sort-keys -- Page code reads the fields in this order.
  ({ type, reason, message });
const createError = (
  message: string,
  reason = "Conversation creation failed"
) => errorOf("ConversationCreationError", reason, message);
const sendError = (reason: string, message: string) =>
  errorOf("SendMessageError", reason, message);
const failed = {
  create: "Conversation creation failed.",
  fetch: "Failed to fetch conversations.",
  send: "Message send failed.",
} as const;
const messageOf = (error: Error | undefined, fallback: string) =>
  error?.message || fallback;

interface Attachment {
  file?: File;
  error?: { reason: string; message: string };
}
const refuse = (message: string, reason = "Invalid attachments") => ({
  error: { message, reason },
});

/** Page code may add one file. */
const attachmentOf = (value: Value, allowed: boolean): Attachment => {
  if (value === null || value === undefined) {
    return {};
  }
  if (!Array.isArray(value)) {
    return refuse(
      "Invalid attachment provided. Expected an array containing one File."
    );
  }
  const [file] = value;
  if (value.length === 0) {
    return {};
  }
  if (!allowed) {
    return refuse(
      "Attachments are disabled for this account in Admin Center.",
      "Attachments disabled"
    );
  }
  if (value.length > 1) {
    return refuse("Invalid attachment provided. Only 1 file is supported.");
  }
  if (!(file instanceof File)) {
    return refuse(
      "Invalid attachment provided. Each attachment must be a File."
    );
  }
  return file.size > uploadLimit
    ? refuse(
        `Invalid attachment provided. Files must be ${uploadLimit / 1024 / 1024} MB or less.`,
        "File too large"
      )
    : { file };
};
const hasText = ({ content }: Fields) => {
  const { text, type } = fieldsOf(content);
  return type === "text" && Boolean(textOf(text)?.trim());
};
const isMessage = (value: Value, withFile: boolean): value is Fields =>
  isFields(value) &&
  (value.metadata === undefined || isMetadata(value.metadata)) &&
  (hasText(value) ||
    (withFile && value.content === undefined && value.metadata !== undefined));
const isAddress = (value: Value) =>
  value === undefined || (isText(value) && URL.canParse(value));
const isRequest = (value: Value, withoutText: boolean) => {
  if (value === null || value === undefined) {
    return true;
  }
  if (!isFields(value)) {
    return false;
  }
  const { attachments, displayName, iconUrl, message, metadata } = value;
  return (
    (displayName === undefined || Boolean(textOf(displayName)?.trim())) &&
    isAddress(iconUrl) &&
    (metadata === undefined || isMetadata(metadata)) &&
    (message === undefined ||
      isMessage(
        message,
        withoutText && Array.isArray(attachments) && attachments.length > 0
      ))
  );
};

const contentsOf = (
  { displayName, iconUrl, message, metadata }: Fields,
  file: File | undefined,
  display: boolean
): NewConversation => {
  const { content, metadata: details } = fieldsOf(message);
  const text = textOf(fieldsOf(content).text);
  return {
    ...(file && { intent: "message:appUser" }),
    ...(isText(displayName) && { displayName }),
    ...(isText(iconUrl) && { iconUrl }),
    ...(isMetadata(metadata) && { metadata }),
    ...(text &&
      !file && {
        message: {
          text,
          ...(!display && isMetadata(details) && { metadata: details }),
        },
      }),
  };
};

/** Commands of the page that make conversations and send messages. */
export const createRequests = (messenger: Messenger) => {
  const { config, core, mayCreate, state, talk, visitor } = messenger;

  const start = async (
    request: Value,
    { display }: { display: boolean },
    answer: Answer
  ) => {
    if (!isRequest(request, !display)) {
      answer(
        createError(
          `Invalid configuration provided for messenger${display ? ":ui" : ""}.newConversation.`,
          "Invalid configuration"
        )
      );
      return;
    }
    const { attachments, message, metadata } = fieldsOf(request);
    const { error, file } = attachmentOf(attachments, config.attachments);
    if (error) {
      answer(createError(error.message, error.reason));
      return;
    }
    const { content, metadata: details } = fieldsOf(message);
    const text = textOf(fieldsOf(content).text);
    const contents = contentsOf(fieldsOf(request), file, display);
    try {
      const conversation = await visitor.start(contents);
      if (display) {
        state.activeId = conversation.id;
        state.screen = "log";
      }
      if (isMetadata(metadata)) {
        state.metadata = metadata;
      }
      if (file) {
        await talk.upload(conversation, file, {
          ...(text && { text }),
          ...(isMetadata(details) && { metadata: details }),
        });
      } else if (text) {
        core.analytics.usage("firstMessageSent", { source: "api" });
      }
      if (state.open && display) {
        await messenger.show(conversation.id);
      }
      answer(null, display ? undefined : summaryOf(conversation));
    } catch (error_) {
      answer(
        createError(
          messageOf(error_ instanceof Error ? error_ : undefined, failed.create)
        )
      );
    }
  };
  const deliver = async (
    conversation: Conversation,
    message: Fields,
    file: File | undefined
  ) => {
    const text = textOf(fieldsOf(message.content).text) ?? "";
    const metadata = fieldsOf(message.metadata);
    if (file) {
      const id = await talk.upload(conversation, file, { metadata, text });
      return { id, receivedAt: Date.now() / 1000 };
    }
    const sent = await talk.send(
      conversation,
      { metadata, text, type: "text" },
      "api"
    );
    return { id: sent.id, receivedAt: sent.received };
  };

  return {
    async fetchConversations(offset: Value, answer: Answer) {
      const fail = (reason: string, message: string) =>
        answer(errorOf("FetchConversationsError", reason, message));
      const from = numberOf(offset ?? 0) ?? -1;
      if (!Number.isInteger(from) || from < 0) {
        fail(
          "Invalid offset",
          "Invalid offset provided. Expected a non-negative integer."
        );
        return;
      }
      if (!visitor.exists()) {
        fail(
          "No user",
          "No user exists. Cannot fetch conversations without an existing user."
        );
        return;
      }
      try {
        const { hasMore, page } = await visitor.fetchPage(from);
        answer(null, { data: page.map(summaryOf), hasMore });
      } catch {
        fail("Failed to fetch conversations", failed.fetch);
      }
    },
    newConversation: (request: Value, answer: Answer) =>
      start(request, { display: false }, answer),
    preConversation(request: Value, answer: Answer) {
      const fail = (reason: string, message: string) =>
        answer(errorOf("PreConversationError", reason, message));
      const { displayName, metadata } = fieldsOf(request);
      if (!isRequest(request, false)) {
        fail(
          "Invalid configuration",
          "Invalid configuration provided for messenger:ui.preConversation."
        );
      } else if (!messenger.customization.preConversation) {
        fail(
          "Pre-conversation disabled",
          "Pre-conversation is disabled. Enable it with messenger:set behavior.messageLog.preConversation before calling messenger:ui.preConversation."
        );
      } else if (state.creating) {
        fail(
          "Conversation creation in progress",
          "Cannot show pre-conversation. Conversation creation is already in progress."
        );
      } else if (visitor.exists() && !state.loaded) {
        fail(
          "Conversations not loaded",
          "Cannot show pre-conversation. Existing conversations have not loaded yet."
        );
      } else if (!mayCreate() && state.conversations.length > 0) {
        fail(
          "Conversation limit reached",
          "Cannot show pre-conversation. The conversation limit has been reached."
        );
      } else {
        state.planned = {
          ...(isText(displayName) && { displayName }),
          ...(isMetadata(metadata) && { metadata }),
        };
        messenger.greet();
        answer(null);
      }
    },
    async sendMessage(message: Value, id: Value, answer: Answer) {
      const { error, file } = attachmentOf(
        fieldsOf(message).attachments,
        config.attachments
      );
      const conversationId = textOf(id)?.trim() ? textOf(id) : undefined;
      if (error) {
        answer(sendError(error.reason, error.message));
      } else if (!isMessage(message, file !== undefined)) {
        answer(
          sendError(
            "Invalid message",
            "Invalid message provided. Expected a valid 'content' object."
          )
        );
      } else if (!conversationId) {
        answer(
          sendError(
            "Invalid conversationId",
            "Invalid conversationId provided. Expected a non-empty string."
          )
        );
      } else if (visitor.exists()) {
        const conversation = findConversation(state, conversationId);
        if (!conversation) {
          answer(
            sendError(
              "Conversation not found",
              `Conversation with id '${conversationId}' not found.`
            )
          );
          return;
        }
        const sent = await quietly(
          deliver(conversation, message, file),
          (failure) =>
            answer(
              sendError("Message send failed", messageOf(failure, failed.send))
            )
        );
        if (sent) {
          answer(null, sent);
        }
      } else {
        answer(
          sendError(
            "No user",
            "No user exists. Cannot send message without an existing user."
          )
        );
      }
    },
    /** Start a conversation and show it. */
    showNew: (request: Value, answer: Answer) =>
      start(request, { display: true }, answer),
  };
};
export type Requests = ReturnType<typeof createRequests>;
