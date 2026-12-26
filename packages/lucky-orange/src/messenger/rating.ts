import { fieldsOf } from "@ownside/core/values";

import type { Conversation, Message } from "./conversation.js";
import { stateOf } from "./conversation.js";
import { ratingFaces } from "./emoji.js";
import { createField } from "./field.js";
import type { Kit } from "./kit.js";
import type { Model } from "./model.js";

/** What the visitor has already answered to a request for a rating. */
export const ratingState = (
  conversation: Conversation,
  request: Message,
  visitorId: string
) => {
  const rated = fieldsOf(stateOf(conversation, visitorId)?.ratedAt);
  const message = conversation.messages.get(String(rated.messageId));
  const isRated =
    rated.messageId === request.id ||
    (message !== undefined && message.createdAt >= request.createdAt);
  return {
    hasFeedback: isRated && Boolean(rated.feedback),
    isRated,
  };
};

const attempt = async (work: Promise<void>, onFailure: () => void) => {
  try {
    await work;
  } catch {
    onFailure();
  }
};

/** Ask how the conversation was. */
export const createRating = (
  kit: Kit,
  model: Model,
  conversation: Conversation,
  request: Message
) => {
  const { button, make } = kit;
  const { chat, people, visitorId } = model;
  const { hasFeedback, isRated } = ratingState(
    conversation,
    request,
    visitorId
  );
  if (isRated) {
    const field = createField(kit, { label: "Tell us more..." });
    const form = make(
      "form",
      { class: "explain" },
      field.element,
      button("Send", undefined, {
        class: "icon",
        icon: "send",
        type: "submit",
      })
    );
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const text = field.input.value.trim();
      if (text) {
        void attempt(chat.explainRating(conversation, request, text), () =>
          field.setError("Please try again.")
        );
      }
    });
    return make(
      "div",
      { class: "prompt rated" },
      make("strong", {}, "Thank you for the feedback!"),
      hasFeedback ? undefined : form
    );
  }
  const names = conversation.members
    .map((id) => people.get(id)?.label)
    .filter(Boolean)
    .join(", ");
  return make(
    "div",
    { class: "prompt rating" },
    make(
      "strong",
      {},
      `How was your conversation${names ? ` with ${names}` : ""}?`
    ),
    make(
      "div",
      { class: "faces" },
      ...ratingFaces.map(({ character, label }, index) =>
        button(
          character,
          () => {
            void attempt(
              chat.rate(conversation, request, index + 1),
              model.changed
            );
          },
          { "aria-label": label, title: label }
        )
      )
    )
  );
};
