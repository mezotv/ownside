import { element } from "@ownside/widget/dom";

import { choose } from "./bot.js";
import type { Context } from "./context.js";
import { cancelTask, labelsOf } from "./context.js";
import { clearPush } from "./conversation.js";
import { icon, iconButton, textButton } from "./icons.js";
import { redraws } from "./redraw.js";
import type { Part } from "./redraw.js";
import { openWindow } from "./session.js";
import { currentProgress, hidesBotName, isShown } from "./state.js";

const mostShown = 99;

/** The closed widget has a place on the page. */
const isResting = ({ state }: Context) =>
  state.ready && state.online && state.phase !== "shutdown" && !isShown(state);

/** A short notice about something that did not work. */
export const createToast = (context: Context): Part => {
  const node = element("div", { class: "fc-toast", role: "alert" });
  const fill = redraws(node);
  const draw = () => {
    const { toast } = context.state;
    node.hidden = !toast;
    fill([toast?.id], () =>
      toast
        ? [
            icon("warning", 16),
            element("span", {}, toast.text),
            iconButton({
              className: "fc-toast-close",
              label: "Close",
              name: "closeToast",
              onClick() {
                cancelTask(context, "toast");
                delete context.state.toast;
                context.render();
              },
              size: 8,
            }),
          ]
        : []
    );
  };
  return { draw, node };
};

/** The bubble above the launcher shows the newest message. */
export const createPush = (context: Context): Part => {
  const node = element("div", { class: "fc-push", role: "status" });
  const fill = redraws(node);
  node.addEventListener("click", () => openWindow(context));
  const draw = () => {
    const { push } = context.state;
    const shown = push && isResting(context) ? push : undefined;
    node.hidden = !shown;
    const { settings } = context.state;
    const company = settings?.company ?? "";
    const plain = hidesBotName(currentProgress(context.state));
    fill([shown, company, plain], () => {
      if (!shown) {
        return [];
      }
      const { avatar, body, choices = [] } = shown;
      const close = iconButton({
        className: "fc-push-close",
        label: "Close",
        name: "closeToast",
        onClick(event) {
          event.stopPropagation();
          clearPush(context);
        },
        size: 11,
      });
      const text = element(
        "button",
        { class: "fc-push-text", type: "button" },
        body
      );
      return [
        close,
        element(
          "div",
          { class: "fc-push-author" },
          avatar
            ? element("img", { alt: "", class: "fc-push-face", src: avatar })
            : element("span", { class: "fc-push-face" }),
          element(
            "span",
            {},
            company ? element("b", {}, company) : null,
            plain ? null : `${company && " "}Bot`
          )
        ),
        text,
        element(
          "div",
          { class: "fc-pills" },
          // The click goes on to the bubble, which opens the window.
          ...choices.map((choice) =>
            textButton(choice.label, "fc-pill", () => {
              context.record.setPlayed();
              void choose(context, choice);
            })
          )
        ),
      ];
    });
  };
  return { draw, node };
};

export const createBadge = (context: Context): Part => {
  const node = element("span", {
    "aria-hidden": true,
    class: "fc-count-badge",
  });
  let last = 0;
  const draw = () => {
    const { settings, unread } = context.state;
    node.hidden =
      !unread || !isResting(context) || settings?.defaultLauncher !== true;
    if (unread !== last) {
      last = unread;
      node.textContent = unread > mostShown ? `${mostShown}+` : String(unread);
    }
  };
  return { draw, node };
};

export const createLauncher = (context: Context) => {
  const node = element(
    "button",
    { class: "fc-launcher", type: "button" },
    icon("launcher", 56)
  );
  node.addEventListener("click", () => openWindow(context));
  return {
    draw() {
      const { settings, unread } = context.state;
      node.hidden = !isResting(context) || settings?.defaultLauncher !== true;
      const name = labelsOf(context).chatTab;
      const label = unread ? `${name} (${unread})` : name;
      if (node.getAttribute("aria-label") !== label) {
        node.setAttribute("aria-label", label);
      }
    },
    node,
  };
};
