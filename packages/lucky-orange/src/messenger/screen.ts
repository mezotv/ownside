import { textOf } from "@ownside/core/values";

import type { Memory } from "./memory.js";

/** The size of the messenger: its button, a window, or the whole page. */
export type ScreenName = "fullscreen" | "launcher" | "messenger";
export type DeviceName = "desktop" | "phone" | "tablet";

export const deviceOf = (width: number): DeviceName => {
  if (width < 599) {
    return "phone";
  }
  return width < 900 ? "tablet" : "desktop";
};

export const createScreen = (memory: Memory, onChange: () => void) => {
  let name: ScreenName = "launcher";
  let device = deviceOf(window.innerWidth);
  return {
    get device() {
      return device;
    },
    get name() {
      return name;
    },
    resize() {
      const next = deviceOf(window.innerWidth);
      if (next !== device) {
        device = next;
        onChange();
      }
    },
    set(next: ScreenName) {
      memory.set("appState", next);
      if (next !== name) {
        name = next;
        onChange();
      }
    },
    /** The screen of the previous page. */
    stored: () => textOf(memory.get("appState")),
  };
};
export type Screen = ReturnType<typeof createScreen>;
