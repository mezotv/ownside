import { later } from "@ownside/core/client";

import type { CustomAttributes } from "./attributes.js";
import { frameScheme, readScheme } from "./color-scheme.js";
import {
  displayType,
  findFrame,
  frameId,
  isOwnPlace,
  isWidePlace,
  readDisplay,
} from "./display.js";
import { create, find } from "./dom.js";
import { inlineStyles, modalStyles } from "./frame-styles.js";
import type { MessageApi } from "./message-api.js";
import type { Session } from "./session.js";
import { Tooltips } from "./tooltips.js";
import type {
  DisplaySettings,
  MessageProperties,
  ShownMessage,
  StepDisplay,
} from "./types.js";

const fade = 300;
const messageAbilities = [
  "MultiStepDisplayTypes",
  "CrossPageStepNavigation",
  "Snooze",
  "TooltipShadow",
];

/** Create the elements at the edges of the page that hold a message. */
const addPlace = (id: string, signal: AbortSignal) => {
  if (!isOwnPlace(id) || find(id)) {
    return;
  }
  const place = create("div", { id });
  signal.addEventListener("abort", () => place.remove(), { once: true });
  if (id === "x-gist-top") {
    document.body.prepend(place);
  } else {
    document.body.append(place);
  }
};
export const hasHeight = (target: string) => {
  const height = find(target)?.style.height;
  return Boolean(height && height !== "0px");
};
const clearPlace = (target: string) => {
  const place = find(target);
  if (!place) {
    return;
  }
  const names = [...place.classList];
  place.classList.remove(...names.filter((name) => name.startsWith("gist-")));
  place.style.removeProperty("height");
  place.style.removeProperty("width");
  place.replaceChildren();
};

/** What the page in a frame accepts. */
type FrameCommand =
  | { action: "showStep"; requestId: string | undefined; stepId: string }
  | {
      action: "updateDisplaySettings";
      displaySettings: DisplaySettings | StepDisplay[];
    }
  | { capabilities: string[]; options: FrameOptions };
interface FrameOptions {
  colorScheme?: string;
  customAttributes: Record<string, string>;
  endpoint: string;
  instanceId: string;
  isEmbed: boolean;
  livePreview: boolean;
  messageId: string;
  properties: MessageProperties | undefined;
  siteId: string;
  stepId?: string;
}

/** Puts messages on the page. Customer.io's page inside the frame draws them. */
export class Frames {
  readonly #api: MessageApi;
  readonly #attributes: CustomAttributes;
  readonly #session: Session;
  readonly tooltips: Tooltips;
  /** Ends the listeners of the message that covers the page. */
  #modal = new AbortController();

  constructor(session: Session, api: MessageApi, attributes: CustomAttributes) {
    this.#session = session;
    this.#api = api;
    this.#attributes = attributes;
    this.tooltips = new Tooltips(session);
  }

  mount(message: ShownMessage, step: string | null) {
    if (this.#session.signal.aborted) {
      return;
    }
    const { colorScheme } = this.#session.config;
    const frame = create("iframe", {
      id: frameId(message),
      src: this.#api.renderer,
    });
    frame.addEventListener("load", () => this.#configure(message, step));
    const type = displayType(message);
    const display = readDisplay(message);
    const scheme = frameScheme(colorScheme);
    if (type === "tooltip") {
      this.tooltips.mount(message, frame);
    } else if (type === "modal") {
      this.#removeModal();
      frame.className = "gist-message";
      document.body.prepend(
        create(
          "div",
          { id: "gist-embed-message" },
          create("style", { textContent: modalStyles(display, scheme) }),
          create(
            "div",
            { className: "gist-background", id: "gist-overlay" },
            frame
          )
        )
      );
    } else {
      this.#mountInline(message, frame, scheme);
    }
  }

  #mountInline(
    message: ShownMessage,
    frame: HTMLIFrameElement,
    scheme: string
  ) {
    const target = message.elementId ?? "";
    addPlace(target, this.#session.signal);
    const place = find(target);
    if (!place) {
      this.#session.log(`No element ${target} for this message.`);
      return;
    }
    const display = readDisplay(message);
    const id = frameId(message);
    place.classList.add(id);
    if (isOwnPlace(target)) {
      place.style.width =
        isWidePlace(target) && !display.hasOwnWidth
          ? "100%"
          : `${display.width}px`;
    }
    if (!hasHeight(target)) {
      place.style.height = "0px";
    }
    frame.className = "gist-frame";
    place.replaceChildren(
      create(
        "div",
        { id: "gist-embed" },
        create("style", { textContent: inlineStyles(id, display, scheme) }),
        create("div", { id: "gist-embed-container" }, frame)
      )
    );
  }

  /** Tell the page in the frame which message to draw. */
  #configure(message: ShownMessage, step: string | null) {
    const { colorScheme, siteId } = this.#session.config;
    const scheme = readScheme(colorScheme);
    const isEmbed = Boolean(message.embedId);
    this.post(message, {
      capabilities: isEmbed ? ["Snooze"] : messageAbilities,
      options: {
        customAttributes: this.#attributes.toObject(),
        endpoint: this.#api.engine,
        instanceId: message.instanceId,
        isEmbed,
        livePreview: false,
        messageId: message.messageId,
        properties: message.properties,
        siteId,
        ...(step && { stepId: step }),
        ...(scheme && { colorScheme: scheme }),
      },
    });
  }

  // eslint-disable-next-line class-methods-use-this -- Every message to a frame goes through its host.
  post(message: ShownMessage, data: FrameCommand) {
    findFrame(message)?.contentWindow?.postMessage(data, "*");
  }

  /** Give the steps back to a frame that loaded again. */
  sendSteps(message: ShownMessage) {
    const { displaySettings } = message;
    if (displaySettings) {
      this.post(message, { action: "updateDisplaySettings", displaySettings });
    }
  }

  /** Show a message that covers the page. */
  revealModal(message: ShownMessage, dismiss: () => void) {
    const overlay = find("gist-overlay");
    const frame = findFrame(message);
    if (!overlay || !frame) {
      return;
    }
    const signal = AbortSignal.any([this.#modal.signal, this.#session.signal]);
    overlay.classList.add("gist-visible");
    frame.classList.add(`gist-${message.position || "center"}`);
    later(signal, 100, () => frame.classList.add("gist-visible"));
    if (!readDisplay(message).exitClick) {
      return;
    }
    document.addEventListener(
      "keydown",
      ({ key }) => {
        if (key === "Escape") {
          dismiss();
        }
      },
      { signal }
    );
    // A click that was meant for the page must not close the message.
    later(signal, 1000, () =>
      overlay.addEventListener("click", dismiss, { signal })
    );
  }

  // eslint-disable-next-line class-methods-use-this -- Counterpart of the other two reveals.
  revealInline({ elementId }: ShownMessage) {
    find(elementId)?.classList.add("gist-visible");
  }

  resize(message: ShownMessage, height: number) {
    if (displayType(message) === "tooltip") {
      this.tooltips.resize(message, height);
      return;
    }
    if (message.elementId && !message.shouldResizeHeight) {
      return;
    }
    const target = find(message.elementId || frameId(message));
    if (!target || height <= 0) {
      return;
    }
    const scale = 2 - height / innerHeight;
    if (height > innerHeight && message.shouldScale && scale >= 0.4) {
      target.style.height = `${height}px`;
      target.style.transform = `translateX(-50%) translateY(-50%) scale(${scale})`;
      return;
    }
    target.style.height = `${Math.min(height, innerHeight)}px`;
  }

  /** Take the elements of a message away. A cover fades out first. */
  async unmount(message: ShownMessage, fades = true) {
    const type = displayType(message);
    if (type === "tooltip") {
      this.tooltips.remove(message);
    } else if (type === "modal") {
      const frame = findFrame(message);
      frame?.classList.remove("gist-visible");
      if (frame && fades) {
        const { promise, resolve } = Promise.withResolvers<null>();
        later(this.#session.signal, fade, () => resolve(null));
        this.#session.signal.addEventListener("abort", () => resolve(null), {
          once: true,
        });
        await promise;
      }
      // Another message can cover the page by now.
      if (!frame || frame.isConnected) {
        this.#removeModal();
      }
    } else if (message.elementId) {
      clearPlace(message.elementId);
    }
  }

  #removeModal() {
    this.#modal.abort();
    this.#modal = new AbortController();
    find("gist-embed-message")?.remove();
  }
}
