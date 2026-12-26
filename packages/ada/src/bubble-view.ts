import { element } from "@ownside/widget/dom";
import type { Scope } from "@ownside/widget/scope";

import type { Engine } from "./engine.js";
import { icon } from "./icons.js";
import { linkFor } from "./parse.js";
import type { Bubble } from "./proactive.js";
import { action, createSlot, hidden } from "./ui.js";

const leaveTime = 200;

/** The messages above the launcher that invite the visitor. */
export const createBubbles = (
  root: ShadowRoot,
  engine: Engine,
  scope: Scope
) => {
  const { account, labels } = engine.context;
  const node = element("main", { class: "bubbles" });
  const show = createSlot(node);
  let shown: Bubble | undefined;
  let version = 0;
  root.append(node);

  const build = (bubble: Bubble) => {
    const { text } = labels;
    const open = () => engine.accept(bubble);
    const pictures = bubble.images.map(({ alt, url }) => {
      const image = element("img", { alt, src: url });
      const button = action(
        { className: "invite picture-invite", onClick: open },
        image
      );
      image.addEventListener("error", () => button.remove());
      return button;
    });
    return [
      action({
        className: "dismiss-bubble",
        icon: "close",
        label: text("CLOSE"),
        onClick() {
          node.classList.add("leaving");
          scope.timeout(() => {
            node.classList.remove("leaving");
            engine.proactive.close(true);
          }, leaveTime);
        },
      }),
      ...bubble.texts.map((words) =>
        action(
          { className: "invite", onClick: open },
          words,
          " ",
          hidden(text("OPEN_CHAT"))
        )
      ),
      ...pictures,
      ...bubble.links.flatMap(({ label, newTab, url }) => {
        const address = linkFor(url, account.protocols);
        if (!address) {
          return [];
        }
        const link = element(
          "a",
          {
            class: "invite link",
            rel: "noopener noreferrer",
            target: newTab ? "_blank" : "_self",
          },
          label,
          icon("external")
        );
        link.setAttribute("href", address);
        return link;
      }),
    ];
  };

  return {
    node,
    /** Show the current message. Returns whether there is one. */
    update() {
      const { bubble } = engine.proactive.shown;
      if (bubble !== shown) {
        shown = bubble;
        version += 1;
      }
      show(String(version), () => (bubble ? build(bubble) : []));
      return bubble !== undefined;
    },
  };
};
