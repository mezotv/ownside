import { fieldsOf, textOf } from "@ownside/core/values";

import { createAnnouncement } from "./announcements.js";
import type { Campaign } from "./campaigns.js";
import { createFrame } from "./frame.js";
import { createInvite } from "./invites.js";
import { createKit } from "./kit.js";
import type { Kit } from "./kit.js";
import { createLauncher, createNotices } from "./launcher.js";
import type { Model } from "./model.js";
import { accentOf, styles } from "./styles.js";
import { createSurvey } from "./survey.js";
import { createWindow } from "./window.js";

const phoneScale = 0.8;

interface Shown {
  item: Campaign & { type?: string | undefined };
  kind: "announcement" | "invite" | "survey";
}
const isLightbox = (shown: Shown | undefined) =>
  shown?.kind === "announcement" && shown.item.type === "lightbox";
const createCampaign = (kit: Kit, model: Model, shown: Shown) => {
  switch (shown.kind) {
    case "announcement": {
      return createAnnouncement(kit, model, shown.item, isLightbox(shown));
    }
    case "invite": {
      return createInvite(kit, model, shown.item);
    }
    default: {
      return createSurvey(kit, model, shown.item);
    }
  }
};
const addStyles = (
  page: Document,
  accentColor: string | undefined,
  most: number
) => {
  const { accent, text } = accentOf(accentColor);
  const view = page.defaultView;
  if (!view) {
    return;
  }
  const sheet = new view.CSSStyleSheet();
  sheet.replaceSync(
    `${styles}:root{--accent:${accent};--accent-fill:${accent};--on-accent:${text};--most:${most}px}`
  );
  page.adoptedStyleSheets = [sheet];
};
const pixels = (value: string | undefined) =>
  Number((value ?? "").replace(/px$/u, "")) || 0;

/** Show the messenger in a frame at the edge of the page. */
export const startView = (model: Model) => {
  const { launcher, screen, signal } = model;
  const accentColor = textOf(fieldsOf(model.chatSettings.styles).accentColor);
  const padding = fieldsOf(launcher.padding);

  const frame = createFrame(model, (page, life) => {
    const kit = createKit(page);
    addStyles(page, accentColor, window.innerWidth);
    const root = kit.make("main", { class: "root" });
    page.body.append(root);
    const chat = createWindow(kit, model);
    const opener = createLauncher(kit, model);
    const notices = createNotices(kit, model);
    let shown: { element: HTMLElement; id: string } | undefined;

    const campaignOf = () => {
      const campaign = model.campaign();
      if (!campaign) {
        shown = undefined;
        return;
      }
      const { id } = campaign.item;
      if (shown?.id !== id) {
        shown = { element: createCampaign(kit, model, campaign), id };
      }
      return shown.element;
    };
    const fit = () => {
      const scale = screen.device === "phone" ? phoneScale : 1;
      frame.fit(
        {
          bottom: pixels(textOf(padding.bottom)) * scale,
          device: screen.device,
          name: screen.name,
        },
        root.getBoundingClientRect()
      );
    };
    const update = () => {
      const scale = screen.device === "phone" ? phoneScale : 1;
      const isOpen = screen.name === "messenger";
      const element = campaignOf();
      const parts = isOpen
        ? [chat.element]
        : [element, notices.element, opener.element].filter(
            (part) => part !== undefined
          );
      root.className = `root ${screen.name}-screen ${screen.device} ${frame.side}`;
      for (const side of ["bottom", "left", "right", "top"]) {
        const size = isOpen ? 0 : pixels(textOf(padding[side])) * scale;
        root.style.setProperty(`padding-${side}`, size > 0 ? `${size}px` : "");
      }
      const isSame =
        root.children.length === parts.length &&
        parts.every((part, index) => root.children[index] === part);
      if (!isSame) {
        root.replaceChildren(...parts);
        if (isOpen) {
          chat.element.querySelector<HTMLElement>(".draft, input")?.focus();
        } else if (element && isLightbox(model.campaign())) {
          element.querySelector<HTMLElement>(".card")?.focus();
        }
      }
      if (isOpen) {
        chat.update();
      } else {
        notices.update();
        opener.update();
      }
      fit();
    };
    const resizes = new ResizeObserver(() => requestAnimationFrame(fit));
    resizes.observe(root);
    const stop = model.watch(update);
    life.addEventListener(
      "abort",
      () => {
        stop();
        resizes.disconnect();
      },
      { once: true }
    );
    const { defaultView } = page;
    defaultView?.addEventListener("focus", model.readActive, { signal: life });
  });
  /** A lightbox needs the whole page until it is closed. */
  model.watch(() => {
    const needsPage = isLightbox(model.campaign());
    if (needsPage && screen.name === "launcher") {
      screen.set("fullscreen");
    } else if (!needsPage && screen.name === "fullscreen") {
      screen.set("launcher");
    }
  });
  window.addEventListener("resize", screen.resize, { signal });
  frame.attach();
};
