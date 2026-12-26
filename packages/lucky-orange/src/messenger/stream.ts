import { fieldsOf, isFields, listOf, textOf } from "@ownside/core/values";

import { withoutCopies } from "./chat.js";
import { contentOf, sortedMessages } from "./conversation.js";
import type { Conversation, Message } from "./conversation.js";
import { createList } from "./kit.js";
import type { Content, Item, Kit, View } from "./kit.js";
import type { Model } from "./model.js";
import { avatar, describeConversation } from "./people-view.js";
import { createRating, ratingState } from "./rating.js";
import { richText } from "./rich-text.js";

const edge = 8;

const note = (kit: Kit, text: string) => kit.make("p", { class: "note" }, text);

/** Say who came or left. */
const describeMembers = (model: Model, { payload }: Message) => {
  const names = listOf(payload.userIds).map(
    (id) => model.people.get(String(id))?.label ?? "Someone"
  );
  const verb = names.length > 1 ? "have" : "has";
  const action = payload.type === "add" ? "joined" : "left";
  return names.length > 0
    ? `${names.join(", ")} ${verb} ${action} the conversation`
    : "";
};
const describeOffline = (model: Model, { members }: Conversation) => {
  const people = members.flatMap((id) => model.people.get(id) ?? []);
  const away = people.filter(({ isAvailable }) => !isAvailable);
  if (members.length === 0 || away.length !== members.length) {
    return "";
  }
  return away.length > 2
    ? "These operators are currently offline."
    : `${away.map(({ label }) => label).join(" & ")} ${away.length > 1 ? "are" : "is"} currently offline.`;
};

const bubble = (
  kit: Kit,
  model: Model,
  message: Message,
  ...content: Content[]
) => {
  const isMine = message.createdBy === model.visitorId;
  const person = model.people.get(message.createdBy ?? "");
  const { company } = describeConversation(model);
  const about = person ?? company;
  return kit.make(
    "div",
    { class: isMine ? "message mine" : "message" },
    isMine ? undefined : avatar(kit, about.label, about.image),
    kit.make("div", { class: "bubble" }, ...content)
  );
};
const pictures = (kit: Kit, { payload }: Message) =>
  listOf(payload.files)
    .filter(isFields)
    .map((file) => {
      const url = textOf(file.publicUrl);
      const name = textOf(file.name) ?? "Picture";
      const image = kit.picture(url, { alt: name });
      const link = kit.link(url, image ? "" : name);
      link.append(image ?? "");
      return link;
    });

/** The messages of the open conversation. */
export const createStream = (kit: Kit, model: Model): View => {
  const { button, make } = kit;
  const { conversations } = model;
  const list = make("div", { class: "messages", role: "log" });
  const element = make("div", { class: "stream", tabindex: "0" }, list);
  const sync = createList(list);
  let shown: Conversation | undefined;
  let last = "";
  let hasScrolled = false;
  let isSearching = false;

  const itemOf = (
    conversation: Conversation,
    message: Message
  ): Item | undefined => {
    const { id, type } = message;
    switch (type) {
      case "message": {
        return {
          create: () =>
            bubble(kit, model, message, richText(kit, contentOf(message))),
          key: `${id}:${contentOf(message)}`,
        };
      }
      case "files": {
        const comments = textOf(message.payload.comments);
        return {
          create: () =>
            bubble(
              kit,
              model,
              message,
              ...pictures(kit, message),
              comments && richText(kit, comments)
            ),
          key: id,
        };
      }
      case "members": {
        const text = describeMembers(model, message);
        return text
          ? { create: () => note(kit, text), key: `${id}:${text}` }
          : undefined;
      }
      case "unaccepted": {
        const text =
          "Connecting you with someone that can help. Just a moment...";
        return { create: () => note(kit, text), key: id };
      }
      case "ratingRequest": {
        const { hasFeedback, isRated } = ratingState(
          conversation,
          message,
          model.visitorId
        );
        return {
          create: () => createRating(kit, model, conversation, message),
          key: `${id}:${isRated}:${hasFeedback}`,
        };
      }
      default: {
        return undefined;
      }
    }
  };
  const typingItems = (conversation: Conversation): Item[] =>
    [...conversation.typing].map(([userId, { isActive, words }]) => {
      const text = Object.values(words).filter(Boolean).join(" ");
      return {
        create: () => {
          const person = model.people.get(userId);
          return make(
            "div",
            { class: "message typing" },
            avatar(kit, person?.label ?? "", person?.image),
            make(
              "div",
              { class: "bubble" },
              text || undefined,
              isActive
                ? make("span", { "aria-label": "Typing", class: "dots" }, "…")
                : undefined
            )
          );
        },
        key: `typing:${userId}:${isActive}:${text}`,
      };
    });
  const notes = (conversation: Conversation): Item[] => {
    const { isBlocked } = model;
    const count = conversation.messages.size;
    const { waiting } = describeConversation(model, conversation);
    const texts = [
      isBlocked ? "You have been blocked" : "",
      conversation.status === "published" && conversation.members.length === 0
        ? (waiting ?? "")
        : "",
      describeOffline(model, conversation),
    ].filter(Boolean);
    const items: Item[] = texts.map((text) => ({
      create: () => note(kit, text),
      key: `note:${text}`,
    }));
    if (
      !isBlocked &&
      conversation.status === "new" &&
      count === 1 &&
      conversations.all().length > 0
    ) {
      items.push({
        create: () =>
          make(
            "p",
            { class: "note" },
            button("See Past Activity", model.showHistory, { icon: "history" })
          ),
        key: "past",
      });
    }
    return items;
  };
  const searchMore = async (direction: "newer" | "older") => {
    if (isSearching || !shown?.id) {
      return;
    }
    isSearching = true;
    const before = element.scrollHeight - element.scrollTop;
    await conversations.searchMore(shown, direction);
    isSearching = false;
    if (direction === "older") {
      // Keep the message in place that the visitor was looking at.
      requestAnimationFrame(() => {
        element.scrollTop = element.scrollHeight - before;
      });
    }
  };
  const onInput = () => {
    hasScrolled = true;
  };
  for (const name of ["wheel", "touchmove", "keydown"]) {
    element.addEventListener(name, onInput, { passive: true });
  }
  element.addEventListener("scroll", () => {
    if (!hasScrolled) {
      return;
    }
    if (element.scrollTop <= edge) {
      void searchMore("older");
    } else if (
      element.scrollTop + element.clientHeight >=
      element.scrollHeight - edge
    ) {
      void searchMore("newer");
    }
  });
  return {
    element,
    update() {
      const { active } = conversations;
      if (!active) {
        sync([]);
        return;
      }
      const items = withoutCopies(sortedMessages(active)).flatMap(
        (message) => itemOf(active, message) ?? []
      );
      const all = [...items, ...typingItems(active), ...notes(active)];
      sync(all);
      const next = all.at(-1)?.key ?? "";
      if (active !== shown || next !== last) {
        hasScrolled &&= active === shown;
        shown = active;
        last = next;
        element.scrollTop = element.scrollHeight;
      }
    },
  };
};

/** The end of the text of a message, for lists and notices. */
export const shorten = (text: string, most: number) =>
  text.length > most ? `${text.slice(0, most).trimEnd()}...` : text;
export const previewOf = (message: Message | undefined) =>
  message
    ? contentOf(message) || textOf(fieldsOf(message.payload).comments) || ""
    : "";
