import { element } from "./dom.js";
import { createPictures } from "./pictures.js";
import { safeMedia } from "./urls.js";

export interface ConversationSummary {
  id: string;
  title: string;
  /** Picture of the person who answers. */
  avatar?: string;
  preview?: string;
  time?: number;
  unread?: boolean;
  /** Small text beside the title, such as the time. */
  detail?: string;
  /** Conversations with the same group share a heading. */
  group?: string;
}

/** Newest first. Each group stands where its newest conversation would. */
const arrange = (items: readonly ConversationSummary[]) => {
  const ordered = items.toSorted(
    (left, right) => (right.time ?? 0) - (left.time ?? 0)
  );
  // Conversations without a group come first, so that no heading covers them.
  const groups = new Map<string, ConversationSummary[]>([["", []]]);
  for (const item of ordered) {
    const { group = "" } = item;
    const members = groups.get(group) ?? [];
    members.push(item);
    groups.set(group, members);
  }
  return [...groups.values()].flat();
};

export const createConversationList = (
  container: HTMLElement,
  labels: { conversations: string; newConversation: string },
  handlers: { onCreate?: () => void; onSelect: (id: string) => void }
) => {
  const pictures = createPictures();
  const list = element("ul", {
    "aria-label": labels.conversations,
    class: "conversations",
  });
  const create = element(
    "button",
    { class: "primary", hidden: !handlers.onCreate, type: "button" },
    labels.newConversation
  );
  create.addEventListener("click", () => handlers.onCreate?.());
  const node = element(
    "div",
    { hidden: true },
    list,
    element("div", { class: "form" }, create)
  );
  container.append(node);
  return {
    element: node,
    set(items: readonly ConversationSummary[]) {
      for (const image of list.querySelectorAll("img")) {
        image.remove();
      }
      let lastGroup = "";
      list.replaceChildren(
        ...arrange(items).flatMap((item) => {
          const { avatar, detail, group = "", id, preview, title } = item;
          const source = safeMedia(avatar ?? "");
          const button = element(
            "button",
            { "data-id": id, type: "button" },
            // A hidden list requests no pictures.
            source
              ? pictures.draw(source, { lazy: true, name: "avatar" })
              : null,
            element(
              "span",
              {},
              element("strong", {}, title),
              detail ? element("small", {}, detail) : null,
              element("span", {}, preview)
            ),
            item.unread
              ? element("i", {
                  "aria-label": "Unread",
                  class: "dot",
                  role: "img",
                })
              : null
          );
          button.addEventListener("click", () => handlers.onSelect(id));
          const heading =
            group && group !== lastGroup
              ? [element("li", { class: "group" }, group)]
              : [];
          lastGroup = group;
          return [...heading, element("li", {}, button)];
        })
      );
    },
    /** Say whether the visitor may start another conversation. */
    setCreatable(creatable: boolean) {
      create.hidden = !(creatable && handlers.onCreate);
    },
    setVisible(visible: boolean) {
      node.hidden = !visible;
    },
  };
};
