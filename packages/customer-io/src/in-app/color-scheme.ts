import { findFrame } from "./display.js";
import type { Session } from "./session.js";
import type { ColorScheme } from "./types.js";

type Shown = "dark" | "light" | undefined;

const declaredScheme = () => {
  const roots: (HTMLElement | null)[] = [
    document.documentElement,
    document.body,
  ];
  for (const root of roots) {
    const scheme = root && getComputedStyle(root).colorScheme;
    if (scheme && scheme !== "normal") {
      return scheme;
    }
  }
};

/** The scheme that messages use. Undefined leaves the choice to the browser. */
export const readScheme = (setting: ColorScheme | undefined): Shown => {
  if (setting === "system") {
    return undefined;
  }
  if (setting !== "auto") {
    return "light";
  }
  const declared = declaredScheme() ?? "";
  const dark = declared.includes("dark");
  const light = declared.includes("light");
  if (dark === light) {
    return undefined;
  }
  return dark ? "dark" : "light";
};

/** The CSS value for a frame. Only two settings let a frame turn dark. */
export const frameScheme = (setting: ColorScheme | undefined) =>
  setting === "system" || setting === "auto" ? "normal" : "light only";

/** Tell messages when the page changes between light and dark. */
export const followScheme = (session: Session) => {
  const { config, signal } = session;
  if (config.colorScheme !== "auto") {
    return;
  }
  let current = readScheme(config.colorScheme);
  const observer = new MutationObserver(() => {
    const next = readScheme(config.colorScheme);
    if (next === current) {
      return;
    }
    current = next;
    for (const message of session.messages) {
      document
        .querySelector<HTMLElement>(
          `#gist-tooltip-${message.instanceId} .gist-tooltip-container`
        )
        ?.style.setProperty("color-scheme", next ?? "light dark");
      findFrame(message)?.contentWindow?.postMessage(
        { action: "updateColorScheme", colorScheme: next ?? "normal" },
        "*"
      );
    }
    session.events.dispatch("colorSchemeChanged", next);
  });
  const watched = { attributeFilter: ["style", "class"], attributes: true };
  observer.observe(document.documentElement, watched);
  // The body is missing while a script in the head runs.
  const body: HTMLElement | null = document.body;
  if (body) {
    observer.observe(body, watched);
  }
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
};
