import { fieldsOf, numberOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { containerLook, frameLook, stylesOf } from "./cta-config.js";
import { node } from "./dom.js";

export interface CtaMessage {
  payload?: Fields;
  type: string;
}
export type HearMessage = (type: string, payload: Fields) => void;
export interface CtaFrameOptions {
  address: string | undefined;
  /** The element whose height follows the frame. */
  container: HTMLElement;
  hear: HearMessage;
  id: number;
  isResizing: boolean;
  label: string;
  signal: AbortSignal;
  srcdoc: string | undefined;
}

/**
 * Show a page that HubSpot hosts for a call to action. The page and this one speak
 * through a channel of their own, which opens once the page has loaded.
 */
export const createCtaFrame = (options: CtaFrameOptions) => {
  const { address, container, hear, id, label, signal, srcdoc } = options;
  let { isResizing } = options;
  const element = node("iframe", {
    allow: "autoplay; fullscreen; clipboard-write",
    "aria-label": label,
    class: "hs-cta-frame",
    "data-test-id": "interactive-frame",
    title: label,
  });
  element.style.visibility = "hidden";
  if (address) {
    element.src = address;
  } else if (srcdoc) {
    // Without an address, the content would otherwise act in the name of this page.
    element.setAttribute(
      "sandbox",
      "allow-forms allow-popups allow-popups-to-escape-sandbox allow-scripts"
    );
    element.srcdoc = srcdoc;
  }
  const channel = new MessageChannel();
  const waiting: CtaMessage[] = [];
  const ready = Promise.withResolvers<true>();
  let isOpen = false;
  channel.port1.addEventListener(
    "message",
    ({ data }: MessageEvent<Value>) => {
      const { payload, type } = fieldsOf(data);
      const name = textOf(type);
      const detail = fieldsOf(payload);
      if (name === "HS_CTA_STARTED") {
        ready.resolve(true);
      }
      const height = numberOf(detail.height);
      if (name === "HS_CTA_NEW_HEIGHT" && height !== undefined && isResizing) {
        const border = Number(
          getComputedStyle(element).borderTopWidth.replace("px", "")
        );
        container.style.height = `${height + 2 * border}px`;
      }
      if (name) {
        hear(name, { ...detail, id });
      }
    },
    { signal }
  );
  channel.port1.start();
  element.addEventListener(
    "load",
    () => {
      if (!isOpen && element.contentWindow) {
        isOpen = true;
        element.contentWindow.postMessage({ type: "HS_CTA_PARENT_INIT" }, "*", [
          channel.port2,
        ]);
        for (const message of waiting.splice(0)) {
          channel.port1.postMessage(message);
        }
      }
    },
    { signal }
  );
  container.append(element);
  return {
    element,
    /** Settles once the call to action has started. */
    ready: ready.promise,
    remove() {
      channel.port1.close();
      element.remove();
    },
    send(message: CtaMessage) {
      if (isOpen) {
        channel.port1.postMessage(message);
      } else {
        waiting.push(message);
      }
    },
    setResizing(value: boolean) {
      isResizing = value;
    },
    show() {
      element.style.visibility = "";
    },
  };
};
export type CtaFrame = ReturnType<typeof createCtaFrame>;

/** Give a frame and its container the look that the account chose. */
export const applyLook = (
  frame: CtaFrame,
  container: HTMLElement,
  config: Fields
) => {
  const styles = stylesOf(config);
  Object.assign(container.style, containerLook(styles));
  Object.assign(frame.element.style, frameLook(styles));
};
