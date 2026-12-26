import { later } from "@ownside/core/client";

import type { Model } from "./model.js";
import type { DeviceName, ScreenName } from "./screen.js";

const frameId = "lo-messenger-frame";
const activeClass = "lo-mobile-messenger-active";
const coverDelay = 500;
const blank =
  '<!doctype html><html lang="en"><head><title>Lucky Orange Messenger</title></head><body></body></html>';

export interface FrameState {
  device: DeviceName;
  /** Space below the button, in pixels. */
  bottom: number;
  name: ScreenName;
}

/** A frame of our own keeps the styles of the page and the messenger apart. */
export const createFrame = (
  { launcher, signal }: Model,
  onLoad: (page: Document, life: AbortSignal) => void
) => {
  const frame = document.createElement("iframe");
  const side = launcher.position === "left" ? "left" : "right";
  let life = new AbortController();
  let stopCover: (() => void) | undefined;

  frame.id = frameId;
  frame.title = "Lucky Orange Messenger";
  frame.srcdoc = blank;
  // Unlike a style element, a sheet also works on pages that refuse inline styles.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(
    `.${activeClass},.${activeClass} body{overflow:hidden!important;position:fixed!important;inset:0!important}`
  );
  const style = (values: Readonly<Record<string, string>>) => {
    for (const [name, value] of Object.entries(values)) {
      frame.style.setProperty(name, value, "important");
    }
  };
  style({
    border: "0",
    bottom: "0",
    "color-scheme": "light",
    display: "block",
    height: "0",
    position: "fixed",
    width: "0",
    "z-index": "9999999999",
  });
  style({ [side]: "0" });
  frame.addEventListener("load", () => {
    // Moving the frame in the page loads it again.
    life.abort();
    life = new AbortController();
    const page = frame.contentDocument;
    if (page && !signal.aborted) {
      onLoad(page, AbortSignal.any([life.signal, signal]));
    }
  });
  /** An open messenger covers a phone, so the page behind it must not scroll. */
  const cover = (isCovered: boolean) => {
    if (isCovered && !stopCover) {
      const stop = later(signal, coverDelay, () => {
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        document.documentElement.classList.add(activeClass);
      });
      stopCover = () => {
        stop();
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
          (known) => known !== sheet
        );
        document.documentElement.classList.remove(activeClass);
      };
    } else if (!isCovered) {
      stopCover?.();
      stopCover = undefined;
    }
  };
  signal.addEventListener(
    "abort",
    () => {
      cover(false);
      life.abort();
      frame.remove();
    },
    { once: true }
  );
  return {
    attach: () => document.body.append(frame),
    /** Give the frame the size that the screen needs. */
    fit({ bottom, device, name }: FrameState, content: DOMRectReadOnly) {
      const isWhole =
        name === "fullscreen" || (name === "messenger" && device === "phone");
      cover(isWhole && name === "messenger");
      if (isWhole) {
        style({
          height: "100%",
          "max-height": "none",
          "min-height": "0",
          width: "100%",
        });
      } else if (name === "messenger") {
        style({
          height: "90%",
          "max-height": `${620 + bottom}px`,
          "min-height": "350px",
          width: "390px",
        });
      } else {
        style({
          height: `${Math.ceil(content.height)}px`,
          "max-height": "none",
          "min-height": "0",
          width: `${Math.ceil(content.width)}px`,
        });
      }
    },
    side,
  };
};
