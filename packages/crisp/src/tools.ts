import type { Chat } from "@ownside/widget/chat";
import { element } from "@ownside/widget/dom";

const emoji = [..."😀😂😊😍😎🤔😢😡👍👎🙏👏🎉❤️🔥✅"].filter(
  (symbol) => symbol !== "\uFE0F"
);

/** Files that wait above the composer for the next message. */
export const createPendingFiles = (
  chat: Chat,
  labels: { close: string; send: string },
  onSendAlone: () => void
) => {
  const list = element("div", { class: "actions", hidden: true });
  list.style.padding = "0 12px 8px";
  chat.composer.element.before(list);
  let files: { name: string; type: string; url: string }[] = [];
  const draw = () => {
    const send = element("button", { type: "button" }, labels.send);
    send.addEventListener("click", onSendAlone);
    list.hidden = files.length === 0;
    list.replaceChildren(
      ...files.map((file) => {
        const node = element(
          "button",
          { "aria-label": `${labels.close}: ${file.name}`, type: "button" },
          `${file.name} ×`
        );
        node.addEventListener("click", () => {
          files = files.filter((item) => item !== file);
          draw();
        });
        return node;
      }),
      send
    );
  };
  return {
    add(file: { name: string; type: string; url: string }) {
      files.push(file);
      draw();
    },
    take() {
      const taken = files;
      files = [];
      draw();
      return taken;
    },
  };
};

/** A short list of emoji that a button opens and closes. */
export const addEmoji = (chat: Chat, label: string) => {
  const { composer } = chat;
  const list = element("div", { class: "actions", hidden: true });
  list.style.padding = "8px 12px 0";
  composer.element.before(list);
  list.append(
    ...emoji.map((symbol) => {
      const node = element("button", { type: "button" }, symbol);
      node.addEventListener("click", () => {
        composer.insert(symbol);
        list.hidden = true;
        composer.focus();
      });
      return node;
    })
  );
  const button = composer.addTool(label, "☺", () => {
    list.hidden = !list.hidden;
    button.setAttribute("aria-expanded", String(!list.hidden));
  });
  button.setAttribute("aria-expanded", "false");
};
