import { later } from "@ownside/core/client";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { listOf, numberOf, parseValue } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { element, iconButton } from "@ownside/widget/dom";

import { idOf } from "./data.js";
import type { Services } from "./services.js";
import { content } from "./ui.js";

const viewedKey = "intercom.viewed-nudges";

/** Show a short hint above the launcher. Selecting it opens the messenger. */
export const createNudge = (services: Services) => {
  const { labels, navigate, overlay, session, signal } = services;
  let hide: (() => void) | undefined;
  return {
    hide: () => hide?.(),
    show(nudge: Fields) {
      const id = idOf(nudge.id);
      const viewed = listOf(
        parseValue(readStorage("sessionStorage", viewedKey))
      );
      if (hide || !id || viewed.map(idOf).includes(id)) {
        return;
      }
      writeStorage(
        "sessionStorage",
        viewedKey,
        JSON.stringify([...viewed, nudge.id])
      );
      const open = element(
        "button",
        { class: "row", type: "button" },
        content(nudge.blocks)
      );
      const node = element(
        "div",
        {
          "aria-label": labels.notification,
          class: "notifications nudge surface enter",
          role: "region",
        },
        open
      );
      const duration =
        numberOf(session.state.settings.nudge_display_duration) ??
        numberOf(nudge.display_duration);
      const cancel = duration
        ? later(signal, duration, () => hide?.())
        : undefined;
      hide = () => {
        cancel?.();
        node.remove();
        hide = undefined;
      };
      open.addEventListener("click", () => {
        hide?.();
        navigate({ view: "home" });
      });
      if (nudge.dismissible !== false) {
        const close = iconButton("close", labels.dismiss, "icon dismiss");
        close.addEventListener("click", () => hide?.());
        node.append(close);
      }
      overlay().root.append(node);
    },
  };
};
