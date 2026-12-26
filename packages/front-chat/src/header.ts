import { later } from "@ownside/core/client";
import { element } from "@ownside/widget/dom";
import { trapFocus } from "@ownside/widget/focus";

import { dismissPrivacy, labelsOf } from "./context.js";
import type { Context } from "./context.js";
import { iconButton, textButton } from "./icons.js";
import { redraws } from "./redraw.js";
import type { Part } from "./redraw.js";
import { hide, restart } from "./session.js";
import { refreshed } from "./state.js";
import type { State } from "./state.js";
import { second } from "./wire.js";

const introTime = 3 * second;

const hasHistory = (state: State) =>
  state.verified && state.page.name !== "history";
const canRestart = (state: State) => {
  const { page, phase } = state;
  if (page.name === "help" || page.name === "history") {
    return false;
  }
  return refreshed(state)
    ? !hasHistory(state)
    : phase === "chat" || phase === "chatbot";
};

export const createHeader = (context: Context, isFull: () => boolean): Part => {
  const node = element("header", { class: "fc-header" });
  const fill = redraws(node);
  const draw = () => {
    const { state } = context;
    const { settings } = state;
    if (!settings) {
      return;
    }
    const labels = labelsOf(context);
    const list = state.page.name === "history";
    const title = list ? labels.conversations : settings.heading;
    const fresh = refreshed(state);
    const shown = {
      close: !settings.hidden.close,
      expand: !isFull() && !settings.hidden.expand,
      history: hasHistory(state),
      mute: settings.sound.mutable && settings.sound.when !== "never",
      restart: canRestart(state),
    };
    node.hidden = settings.hidden.header;
    fill(
      [
        labels.collapse,
        fresh,
        list,
        settings.subHeading,
        shown,
        state.expanded,
        state.logo,
        state.muted,
        title,
      ],
      () => [
        shown.history
          ? iconButton({
              className: "fc-back",
              label: labels.history,
              name: "history",
              onClick() {
                state.page = { name: "history" };
                context.render();
              },
            })
          : null,
        state.logo && !list
          ? element("img", { alt: "", class: "fc-logo", src: state.logo })
          : null,
        element(
          "div",
          { class: "fc-title" },
          element("span", { class: "fc-name" }, title),
          settings.subHeading && !list
            ? element("span", { class: "fc-subtitle" }, settings.subHeading)
            : null
        ),
        shown.mute
          ? iconButton({
              label: state.muted ? labels.unmute : labels.mute,
              name: state.muted ? "unmute" : "mute",
              onClick() {
                state.muted = !state.muted;
                context.render();
              },
            })
          : null,
        shown.restart
          ? iconButton({
              label: labels.restart,
              name: fresh ? "edit" : "restart",
              onClick() {
                state.restarting = true;
                context.render();
              },
            })
          : null,
        shown.expand
          ? iconButton({
              label: state.expanded ? labels.standard : labels.expand,
              name: state.expanded ? "contract" : "expand",
              onClick() {
                state.expanded = !state.expanded;
                context.render();
              },
            })
          : null,
        shown.close
          ? iconButton({
              className: "fc-close",
              label: labels.collapse,
              name: "close",
              onClick() {
                hide(context);
                if (settings.reloadOnClose && isFull()) {
                  location.reload();
                }
              },
              size: 14,
            })
          : null,
      ]
    );
  };
  return { draw, node };
};

/** The first time, the refreshed look opens with a larger heading that leaves. */
export const createIntro = (context: Context, root: HTMLElement): Part => {
  const node = element("div", { "aria-hidden": "true", class: "fc-intro" });
  const fill = redraws(node);
  let started = false;
  const draw = () => {
    const { lifetime, record, state } = context;
    const { settings } = state;
    if (!settings || !refreshed(state) || started || record.played) {
      return;
    }
    started = true;
    root.toggleAttribute("data-intro", true);
    node.hidden = settings.hidden.header;
    fill([settings.heading, settings.subHeading, state.logo], () => [
      state.logo
        ? element("img", { alt: "", class: "fc-logo", src: state.logo })
        : null,
      element("div", { class: "fc-name" }, settings.heading),
      settings.subHeading
        ? element("div", { class: "fc-subtitle" }, settings.subHeading)
        : null,
    ]);
    later(lifetime, introTime, () => {
      record.setPlayed();
      delete root.dataset.intro;
      node.replaceChildren();
    });
  };
  return { draw, node };
};

/** Ask before the current conversation ends. */
export const createRestartDialog = (context: Context): Part => {
  const node = element("div", { class: "fc-cover" });
  const fill = redraws(node);
  trapFocus(node);
  const cancel = () => {
    context.state.restarting = false;
    context.render();
  };
  node.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      cancel();
    }
  });
  const draw = () => {
    const { page, restarting } = context.state;
    const labels = labelsOf(context);
    node.hidden = !restarting;
    const drawn = fill([restarting, page.name, labels.restart], () =>
      restarting
        ? [
            element(
              "div",
              {
                "aria-label": labels.restart,
                "aria-modal": "true",
                class: "fc-dialog",
                role: "dialog",
              },
              element("div", { class: "fc-dialog-title" }, labels.restart),
              element(
                "div",
                { class: "fc-dialog-text" },
                labels.restartQuestion
              ),
              element(
                "div",
                { class: "fc-dialog-actions" },
                textButton("Cancel", "fc-plain", cancel),
                textButton(labels.restart, "fc-strong", () => {
                  void restart(
                    context,
                    page.name === "history"
                      ? "restart_from_conversation_history"
                      : "restart_from_window_header"
                  );
                })
              )
            ),
          ]
        : []
    );
    if (drawn && restarting) {
      node.querySelector("button")?.focus({ preventScroll: true });
    }
  };
  return { draw, node };
};

const sentenceEnd = /[.!?。]$/u;
export const createPrivacy = (context: Context): Part => {
  const node = element("div", { class: "fc-privacy" });
  const fill = redraws(node);
  const draw = () => {
    const { privacyHidden, settings } = context.state;
    const privacy = privacyHidden ? undefined : settings?.privacy;
    const labels = labelsOf(context);
    node.hidden = !privacy;
    fill([privacy, labels.privacy], () =>
      privacy
        ? [
            element(
              "div",
              { class: "fc-privacy-box" },
              element(
                "span",
                {},
                privacy.message,
                sentenceEnd.test(privacy.message) ? null : ".",
                privacy.link ? " " : null,
                privacy.link
                  ? element(
                      "a",
                      {
                        href: privacy.link,
                        rel: "noopener noreferrer",
                        target: "_blank",
                      },
                      labels.privacy
                    )
                  : null
              ),
              iconButton({
                label: "Close",
                name: "closeBanner",
                onClick(event) {
                  event.stopPropagation();
                  dismissPrivacy(context);
                  context.render();
                },
                size: 8,
              })
            ),
          ]
        : []
    );
  };
  return { draw, node };
};
