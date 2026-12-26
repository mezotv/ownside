import type { Chat } from "@ownside/widget/chat";
import { element } from "@ownside/widget/dom";

import type { ZendeskLabels } from "./labels.js";

/** Files that wait beside the composer until the visitor sends them. */
export const createStaging = (
  chat: Chat,
  labels: ZendeskLabels,
  limit: number
) => {
  let files: File[] = [];
  const list = element("ul", { class: "staged" });
  chat.composer.element.before(list);
  const draw = () => {
    chat.composer.setReady(files.length > 0);
    list.replaceChildren(
      ...files.map((file) => {
        const remove = element(
          "button",
          {
            "aria-label": labels.removeFile(file.name),
            class: "secondary",
            type: "button",
          },
          "×"
        );
        remove.addEventListener("click", () => {
          files = files.filter((other) => other !== file);
          draw();
        });
        return element("li", {}, file.name, " ", remove);
      })
    );
  };
  return {
    /** Keep the files that are small enough. False when one was too large. */
    add(added: readonly File[]) {
      const fitting = added.filter(({ size }) => size <= limit);
      files = [...files, ...fitting];
      draw();
      return fitting.length === added.length;
    },
    take() {
      const taken = files;
      files = [];
      draw();
      return taken;
    },
  };
};
