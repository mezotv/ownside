import { createChat } from "@ownside/widget/chat";
import type { ChatHandlers, ChatMessage } from "@ownside/widget/chat";
import { element } from "@ownside/widget/dom";
import type { Scope } from "@ownside/widget/scope";

import type { CrispLabels } from "./labels.js";
import { directionOf } from "./locale.js";
import { showUnreadTitle } from "./page-title.js";
import { accentOf } from "./settings.js";
import type { Website } from "./settings.js";

const modeOf = (name: string) =>
  name === "auto" ? "system" : ({ dark: "dark" } as const)[name];

/** The visible parts of the chat and how the page can restyle them. */
export const createView = (
  scope: Scope,
  website: Website,
  labels: CrispLabels,
  locale: string,
  handlers: ChatHandlers
) => {
  const chat = createChat({
    ...handlers,
    dir: directionOf(locale),
    id: "crisp-chatbox",
    labels,
    lang: locale,
    title: website.name,
    zIndex: 1_000_000,
  });
  const branding = element(
    "a",
    {
      class: "meta",
      href: "https://crisp.chat/",
      rel: "noopener noreferrer",
      target: "_blank",
    },
    "Crisp"
  );
  Object.assign(branding.style, { display: "block", padding: "0 16px 6px" });
  branding.hidden = !website.branding;
  chat.composer.element.after(branding);
  const tip = element(
    "button",
    { class: "surface enter", hidden: true, type: "button" },
    labels.tip
  );
  Object.assign(tip.style, {
    bottom: "calc(var(--ownside-bottom, 20px) + 66px)",
    padding: "10px 14px",
    position: "fixed",
    right: "var(--ownside-side, 20px)",
    zIndex: "var(--ownside-layer)",
  });
  tip.addEventListener("click", () => {
    tip.hidden = true;
    if (!handlers.onLauncher?.()) {
      chat.open(true);
    }
  });
  chat.host.root.append(tip);

  const applyTheme = () => {
    const { text } = website;
    const accent = accentOf(text.color_theme);
    const mode = modeOf(text.color_mode);
    chat.setTheme({ ...(accent && { accent }), ...(mode && { mode }) });
  };
  const applyPosition = () => {
    const { flag, text } = website;
    const flash = text.presentation === "flash";
    const left = flash ? text.flash_position === "left" : flag.position_reverse;
    const centered = flash && text.flash_position === "center";
    tip.style.right = left ? "auto" : "var(--ownside-side, 20px)";
    tip.style.left = left ? "var(--ownside-side, 20px)" : "auto";
    chat.setPosition({
      horizontal: centered ? Math.max(20, (window.innerWidth - 376) / 2) : 20,
      side: left ? "left" : "right",
    });
  };
  const refresh = () => {
    applyTheme();
    applyPosition();
  };
  refresh();
  let cancelTip: (() => void) | undefined;
  return {
    chat,
    dispose() {
      showUnreadTitle(0);
      chat.dispose();
    },
    draw(message: ChatMessage) {
      chat.messages.upsert(message);
    },
    refresh,
    setExpanded(expanded: boolean) {
      const panel = chat.host.root.querySelector<HTMLElement>(".panel");
      if (panel) {
        panel.style.width = expanded ? "min(720px, calc(100vw - 32px))" : "";
      }
    },
    setLayer: chat.host.setLayer,
    /** Point a new visitor to the chat for a while. */
    setTip(visible: boolean) {
      cancelTip?.();
      tip.hidden = !visible || chat.isOpen;
      if (visible) {
        cancelTip = scope.timeout(() => {
          tip.hidden = true;
        }, 20_000);
      }
    },
    setTipFaces(urls: readonly string[]) {
      tip.replaceChildren(
        ...urls.map((src) => element("img", { alt: "", class: "avatar", src })),
        ` ${labels.tip}`
      );
    },
    setUnread(count: number, inTitle: boolean) {
      chat.setUnread(count);
      showUnreadTitle(inTitle ? count : 0);
    },
  };
};

export type View = ReturnType<typeof createView>;
