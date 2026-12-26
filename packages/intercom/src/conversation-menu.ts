import { quietly } from "@ownside/core/async";
import type { Fields } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import type { Services } from "./services.js";
import type { Thread } from "./thread.js";
import { button } from "./ui.js";
import type { WindowSize } from "./window-size.js";

const place = ["messenger", "in_conversation"] as const;
const fileName = /filename="(?<name>[^"]+)"/u;

export interface MenuHandlers {
  fail: (text: string) => void;
  search: (id: string) => void;
  size: WindowSize;
  thread: Thread;
}

/** Save the text of a conversation as a file. */
const download = (text: string, name: string) => {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const link = element("a", { download: name, href: url });
  link.click();
  URL.revokeObjectURL(url);
};

/** The menu in the header of a conversation. */
export const createConversationMenu = (
  { labels, layout, metrics, navigate, session, signal }: Services,
  { fail, search, size, thread }: MenuHandlers
) => {
  const list = element("div", { class: "menu", hidden: true, role: "menu" });
  const known = () => {
    const { current } = thread;
    return current === "new" ? undefined : current;
  };
  const context = () =>
    known() ? "existing_conversation" : "new_conversation";
  const facts = (): Fields => ({
    ...(known() ? { conversationId: known() } : null),
    ...(layout.name === "spotlight" ? { fin_only: "true" } : null),
  });

  const save = async (id: string) => {
    metrics.add(
      ["download_transcript", "conversation", "messenger", "more_menu"],
      {
        conversation_id: id,
      }
    );
    const answer = await quietly(
      session.send("/conversations/transcript", { conversation_id: id })
    );
    if (signal.aborted) {
      return;
    }
    if (answer?.ok) {
      const name = fileName.exec(answer.disposition ?? "")?.groups?.name;
      download(answer.text ?? "", name ?? `transcript-${id}.txt`);
    } else {
      fail(labels.transcriptFailed);
    }
  };
  const items = () => {
    const id = known();
    const talks = id !== undefined && layout.name !== "spotlight";
    return [
      size.available && {
        label: size.isWide ? labels.windowNarrow : labels.windowWide,
        run: () => size.toggle(context(), facts()),
      },
      talks && {
        label: labels.searchConversation,
        run: () => search(id),
      },
      talks &&
        thread.hasFiles && {
          label: labels.attachments,
          run() {
            metrics.add(["clicked", "media_gallery", ...place], {
              conversation_id: id,
            });
            navigate({ id, view: "attachments" });
          },
        },
      id !== undefined && {
        label: labels.transcript,
        run() {
          void save(id);
        },
      },
    ].filter((item) => item !== false);
  };
  const close = () => {
    list.hidden = true;
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    trigger.setAttribute("aria-expanded", "false");
  };
  const trigger = button(
    "⋯",
    () => {
      if (!list.hidden) {
        close();
        return;
      }
      list.replaceChildren(
        ...items().map(({ label, run }) => {
          const item = button(
            label,
            () => {
              close();
              trigger.focus();
              run();
            },
            "row"
          );
          item.setAttribute("role", "menuitem");
          return item;
        })
      );
      list.hidden = false;
      trigger.setAttribute("aria-expanded", "true");
      list.querySelector("button")?.focus();
      metrics.add(["clicked", "more_menu", "messenger", context()], facts());
    },
    "secondary",
    labels.menu
  );
  trigger.setAttribute("aria-haspopup", "menu");
  close();
  const node = element("div", { class: "options" }, trigger, list);
  node.addEventListener("keydown", (event) => {
    if (list.hidden) {
      return;
    }
    const choices = [...list.querySelectorAll("button")];
    const at = choices.findIndex((choice) => choice.matches(":focus"));
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (event.key === "Escape") {
      event.stopPropagation();
      close();
      trigger.focus();
    } else if (step) {
      event.preventDefault();
      choices.at((at + step) % choices.length)?.focus();
    }
  });
  node.addEventListener("focusout", ({ relatedTarget }) => {
    if (relatedTarget instanceof Node && !node.contains(relatedTarget)) {
      close();
    }
  });
  return {
    close,
    element: node,
    /** Show the menu only where it has something to offer. */
    refresh(visible: boolean) {
      close();
      node.hidden = !visible || items().length === 0;
    },
  };
};

export type ConversationMenu = ReturnType<typeof createConversationMenu>;
