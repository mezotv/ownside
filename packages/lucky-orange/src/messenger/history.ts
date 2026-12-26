import { fieldsOf, textOf } from "@ownside/core/values";

import { createConversation, latestMessage } from "./conversation.js";
import type { Conversation } from "./conversation.js";
import { createList } from "./kit.js";
import type { Kit, View } from "./kit.js";
import type { Model } from "./model.js";
import { avatar, describeConversation } from "./people-view.js";
import { previewOf, shorten } from "./stream.js";

const previewLength = 75;

/** Announcements that the visitor closed stay readable as conversations. */
const dismissedAnnouncements = (model: Model) =>
  model.announcements.dismissed().map(({ dismissedAt, id, settings }) => {
    const { content, image } = fieldsOf(settings.display);
    const createdAt = new Date(dismissedAt).getTime() || 0;
    return createConversation({
      createdAt,
      image: textOf(fieldsOf(image).url),
      messages: new Map([
        [
          id,
          {
            createdAt,
            createdBy: undefined,
            id,
            isInternal: false,
            payload: {
              content: textOf(content) || "_This announcement has no content._",
            },
            type: "message",
          },
        ],
      ]),
      status: "announcement",
    });
  });
const timeOf = (conversation: Conversation) =>
  latestMessage(conversation)?.createdAt ?? conversation.createdAt;

export const createHistory = (kit: Kit, model: Model): View => {
  const { make } = kit;
  const list = make("ul", { class: "history" });
  const sync = createList(list);
  const rowOf = (conversation: Conversation) => {
    const { company, faces, isOffline, title } = describeConversation(
      model,
      conversation
    );
    const isAnnouncement = conversation.status === "announcement";
    const face = faces[0] ?? company;
    const row = make(
      "button",
      { class: "row", type: "button" },
      avatar(kit, face.label, conversation.image ?? face.image),
      make(
        "span",
        { class: "about" },
        make("strong", {}, isAnnouncement ? "Announcement" : title),
        isOffline && conversation.members.length > 0
          ? make("small", { class: "chip" }, "Offline")
          : undefined,
        make(
          "span",
          {},
          shorten(previewOf(latestMessage(conversation)), previewLength)
        )
      ),
      make(
        "time",
        {},
        new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
          timeOf(conversation)
        )
      ),
      model.unread(conversation) > 0
        ? make("span", { "aria-label": "Unread", class: "dot" })
        : undefined
    );
    row.addEventListener("click", () => model.show(conversation));
    return make("li", {}, row);
  };
  return {
    element: list,
    update() {
      const items = [
        ...model.conversations.all(),
        ...dismissedAnnouncements(model),
      ].toSorted((left, right) => timeOf(right) - timeOf(left));
      sync(
        items.map((conversation) => ({
          create: () => rowOf(conversation),
          key: [
            conversation.id ?? `announcement-${timeOf(conversation)}`,
            timeOf(conversation),
            model.unread(conversation),
            conversation.members.join(","),
            model.people.available().length,
          ].join(":"),
        }))
      );
    },
  };
};
