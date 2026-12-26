import { later } from "@ownside/core/client";

/** A phone changes the height in many steps while its keyboard opens. */
const settled = 80;
const properties = ["height", "max-height", "overflow"] as const;

/** Fit the full-screen window and the page to the part that a phone keyboard leaves. */
export const createViewportFit = (
  host: HTMLElement,
  isFullscreen: () => boolean,
  lifetime: AbortSignal
) => {
  const view = window.visualViewport;
  let release: (() => void) | undefined;
  let cancel: (() => void) | undefined;
  const restore = () => {
    release?.();
    release = undefined;
  };
  const fit = () => {
    if (!view || !isFullscreen()) {
      return;
    }
    const parts = [document.body, document.documentElement];
    if (!release) {
      const before = parts.map((part) =>
        properties.map((name) => part.style.getPropertyValue(name))
      );
      release = () => {
        for (const [index, part] of parts.entries()) {
          for (const [at, name] of properties.entries()) {
            part.style.setProperty(name, before[index]?.[at] ?? "");
          }
        }
        host.style.removeProperty("--fc-height");
      };
    }
    const height = `${view.height}px`;
    for (const { style } of parts) {
      style.setProperty("height", height);
      style.setProperty("max-height", height);
      style.setProperty("overflow", "hidden");
    }
    host.style.setProperty("--fc-height", height);
    document.body.scrollIntoView({ behavior: "instant", block: "start" });
  };
  view?.addEventListener(
    "resize",
    () => {
      cancel?.();
      cancel = later(lifetime, settled, fit);
    },
    { signal: lifetime }
  );
  lifetime.addEventListener("abort", restore, { once: true });
  return {
    /** The page gets its own height back when the window leaves the full screen. */
    draw() {
      if (!isFullscreen()) {
        restore();
      }
    },
  };
};
