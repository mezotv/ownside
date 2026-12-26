import { later } from "@ownside/core/client";
import { textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { openBanner } from "@ownside/widget/banner";
import { element } from "@ownside/widget/dom";
import { readableOn } from "@ownside/widget/theme";

import { idOf, rowsOf } from "./data.js";
import type { Services } from "./services.js";
import { button, content, reactions } from "./ui.js";

const actions = {
  button: 5,
  email: 3,
  link: 1,
  reaction: 2,
  tour: 4,
};
/** Time that an answer stays visible before the banner closes. */
const farewell = 2000;

/** Show one banner at a time, in the order in which they arrive. */
export const createBanners = (
  services: Services,
  startTour: (id: string) => void
) => {
  const { labels, openLink, overlay, session, signal } = services;
  let queue: Fields[] = [];
  let shown: { id: string; view: ReturnType<typeof openBanner> } | undefined;

  const drawAction = (banner: Fields, dismiss: () => void): Node | null => {
    const path = `/banners/${idOf(banner.banner_id)}`;
    const view = { banner_view_id: banner.banner_view_id };
    const title = textOf(banner.action_title) ?? labels.open;
    const dismissSoon = () => {
      if (banner.dismiss_on_action) {
        later(signal, farewell, dismiss);
      }
    };
    switch (banner.banner_action) {
      case actions.link:
      case actions.button: {
        return button(title, () => {
          openLink(
            textOf(banner.action_href) ?? "",
            banner.banner_action_target === 0
          );
          if (banner.dismiss_on_action) {
            dismiss();
          }
        });
      }
      case actions.tour: {
        return button(title, () => {
          startTour(idOf(banner.action_content_id));
          if (banner.dismiss_on_action) {
            dismiss();
          }
        });
      }
      case actions.reaction: {
        return reactions(
          rowsOf(banner.reaction_set).map((item, index) => ({
            index,
            text: textOf(item.unicode_emoticon) ?? "",
          })),
          undefined,
          ({ text }) => {
            void session.read(`${path}/react`, { reaction: text, ...view });
            dismissSoon();
          }
        );
      }
      case actions.email: {
        const input = element("input", {
          "aria-label": labels.email,
          autocomplete: "email",
          placeholder: labels.email,
          required: true,
          type: "email",
        });
        const form = element(
          "form",
          { class: "inline" },
          input,
          element("button", { type: "submit" }, labels.submit)
        );
        form.addEventListener("submit", (event) => {
          event.preventDefault();
          void session.read(`${path}/collect_email`, {
            email: input.value.trim(),
            ...view,
          });
          form.replaceChildren(labels.thanks);
          dismissSoon();
        });
        return form;
      }
      default: {
        return null;
      }
    }
  };

  signal.addEventListener("abort", () => shown?.view.dispose(), { once: true });
  const draw = () => {
    const [banner] = queue;
    const id = idOf(banner?.banner_id);
    if (shown?.id === id) {
      return;
    }
    shown?.view.dispose();
    shown = undefined;
    if (!banner) {
      return;
    }
    const remove = () => {
      queue = queue.filter((item) => item !== banner);
      draw();
    };
    const dismiss = () => {
      if (!queue.includes(banner)) {
        return;
      }
      void session.read(`/banners/${id}/dismiss`, {
        banner_view_id: banner.banner_view_id,
      });
      remove();
    };
    const view = openBanner(
      overlay(),
      element(
        "div",
        { class: "announcement" },
        content(banner.blocks),
        drawAction(banner, dismiss)
      ),
      {
        closeLabel: labels.dismiss,
        dismissible: banner.show_dismiss_button !== false,
        label: labels.notification,
        onDismiss: dismiss,
        position: banner.banner_position === 1 ? "bottom" : "top",
        pushPage: banner.banner_style === 0,
      }
    );
    const color = textOf(banner.color) ?? "";
    if (CSS.supports("color", color)) {
      view.element.style.setProperty("--banner", color);
      view.element.style.color = readableOn(color);
    }
    if (banner.banner_style === 1) {
      view.element.classList.add("floating");
    }
    shown = { id, view };
  };
  return {
    add(banner: Fields) {
      queue = [
        ...queue.filter(
          (item) => idOf(item.banner_id) !== idOf(banner.banner_id)
        ),
        banner,
      ];
      draw();
    },
    /** Remove the banners of a rule that no longer matches. */
    removeRule(ruleset: string) {
      queue = queue.filter((item) => idOf(item.ruleset_id) !== ruleset);
      draw();
    },
    set(banners: readonly Fields[]) {
      queue = [...banners];
      draw();
    },
  };
};
