import { element } from "@ownside/widget/dom";

import { action } from "./ui.js";
import type { Ui } from "./ui.js";

/** The menu that takes the place of the settings during a call. */
export const createCallMenu = (
  { engine, root, scope, text }: Ui,
  button: HTMLButtonElement
) => {
  const { state, voice } = engine;
  let menu: HTMLElement | undefined;
  const close = () => {
    if (menu) {
      const hadFocus = menu.contains(root.activeElement);
      menu.remove();
      menu = undefined;
      button.setAttribute("aria-expanded", "false");
      if (hadFocus) {
        button.focus();
      }
    }
  };
  const open = () => {
    const toggle = action(
      {
        className: "row-button",
        onClick() {
          close();
          voice.toggleTranscript();
        },
        role: "menuitem",
      },
      text(
        state.voice?.transcript
          ? "VOICE_TRANSCRIPT_HIDE"
          : "VOICE_TRANSCRIPT_SHOW"
      )
    );
    menu = element(
      "div",
      { "aria-label": text("MORE_OPTIONS"), class: "call-menu", role: "menu" },
      toggle
    );
    menu.addEventListener("keydown", (event) => {
      if (event.key === "Escape" || event.key === "Tab") {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    });
    button.closest("section")?.append(menu);
    button.setAttribute("aria-expanded", "true");
    toggle.focus();
  };
  const outside = (event: Event) => {
    const path = event.composedPath();
    if (menu && !path.includes(menu) && !path.includes(button)) {
      close();
    }
  };
  document.addEventListener("pointerdown", outside, true);
  scope.add(() => document.removeEventListener("pointerdown", outside, true));
  return {
    close,
    toggle: () => (menu ? close() : open()),
  };
};
