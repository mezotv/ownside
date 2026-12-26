import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";

import type { Appearance } from "./branding.js";
import type { Engine } from "./engine.js";
import { icon } from "./icons.js";
import { createSlot, hidden, setAttribute } from "./ui.js";

const most = 99;

const unreadText = ({ context }: Engine, count: number) => {
  const { labels } = context;
  if (count > most) {
    return labels.text("LAUNCHER_UNREAD_MAX");
  }
  return labels.text(
    count === 1 ? "LAUNCHER_UNREAD_SINGULAR" : "LAUNCHER_UNREAD_PLURAL",
    { count }
  );
};

/** The round button that opens the chat, or a wide one with a text. */
export const createLauncher = (root: ShadowRoot, engine: Engine) => {
  const { context, state } = engine;
  const node = element("button", { class: "launch", type: "button" });
  const show = createSlot(node);
  node.addEventListener("click", () => {
    if (state.opened) {
      engine.hide();
    } else {
      engine.open();
    }
  });
  root.append(node);
  return {
    node,
    update({ launcher }: Appearance) {
      const { emoji } = engine.proactive.shown;
      const { unread } = state;
      const name = launcher.text || context.labels.text("OPEN_CHAT");
      node.classList.toggle("labelled", Boolean(launcher.text));
      setAttribute(
        node,
        "aria-label",
        unread > 0 ? `${name}, ${unreadText(engine, unread)}` : name
      );
      show(
        JSON.stringify([
          launcher.icon,
          launcher.text,
          emoji,
          unread,
          state.dot,
          name,
        ]),
        () => {
          const picture = (): Child => {
            if (emoji) {
              return element("span", { class: "emoji" }, emoji);
            }
            if (launcher.icon) {
              const image = element("img", { alt: "", src: launcher.icon });
              image.addEventListener("error", () =>
                image.replaceWith(icon("bubble"))
              );
              return image;
            }
            return icon("bubble");
          };
          return [
            picture(),
            launcher.text
              ? element("span", { class: "launch-text" }, launcher.text)
              : undefined,
            launcher.text ? " " : undefined,
            launcher.text || unread > 0
              ? hidden(unread > 0 ? `${name}, ` : name)
              : undefined,
            unread > 0
              ? element(
                  "span",
                  { class: "count" },
                  unread > most ? `${most}+` : String(unread)
                )
              : undefined,
            unread === 0 && state.dot
              ? element("span", { "aria-hidden": "true", class: "mark" })
              : undefined,
          ];
        }
      );
    },
  };
};
