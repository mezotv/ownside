import type { Fields } from "@ownside/core/values";
import { fieldsOf, textOf } from "@ownside/core/values";

import { followButton } from "./cta-button.js";
import { followChat } from "./cta-chat.js";
import type { ChatPage } from "./cta-chat.js";
import {
  containerLook,
  followsContent,
  frameAddress,
  idOf,
  isEmbedded,
  isFloating,
  isVariable,
  kindOf,
  positionOf,
  stylesOf,
} from "./cta-config.js";
import type { CtaPlace } from "./cta-config.js";
import { applyLook, createCtaFrame } from "./cta-frame.js";
import type { CtaFrame, CtaMessage, HearMessage } from "./cta-frame.js";
import type { Frequencies } from "./cta-frequency.js";
import { createLayers } from "./cta-look.js";
import type { CtaElements } from "./cta-page.js";
import { followTriggers } from "./cta-triggers.js";
import type { CtaTrigger } from "./cta-triggers.js";
import { node } from "./dom.js";

export interface OverlayHost {
  broadcast: (id: number, message: CtaMessage) => void;
  closed: (id: number) => void;
  configs: ReadonlyMap<number, Fields>;
  frequencies: Frequencies;
  hear: HearMessage;
  /** Whether a message may open a call to action. */
  isTrusted: (event: MessageEvent) => boolean;
  page: ChatPage;
  place: CtaPlace;
  /** Follow the messages for a frame, until it is removed. */
  register: (id: number, frame: CtaFrame) => () => void;
  signal: AbortSignal;
  triggered: (id: number, trigger: CtaTrigger) => void;
  viewed: (id: number) => void;
}
interface Overlay {
  config: Fields;
  element: HTMLElement;
  frame: CtaFrame;
  isOpen: boolean;
  remove: () => void;
}
interface Pressed {
  button: HTMLElement;
  remove: () => void;
}

const slides = new Set([
  "BOTTOM_LEFT",
  "BOTTOM_RIGHT",
  "TOP_LEFT",
  "TOP_RIGHT",
]);
const edges = ["BOTTOM", "TOP"];
/** The part of the screen that an overlay takes. Two overlays cannot share one. */
const slotOf = (config: Fields, isMobile: boolean) => {
  const kind = kindOf(config);
  if (kind === "MODAL") {
    return "modal";
  }
  const position = positionOf(config);
  if (isFloating(config)) {
    return isMobile ? "floating" : `floating ${position}`;
  }
  const edge = edges.find((name) => position.startsWith(name));
  if (!edge || (kind !== "BANNER" && kind !== "SLIDE_IN")) {
    return;
  }
  return isMobile ? "banner" : `banner ${edge}`;
};
const isTopBanner = (config: Fields) =>
  kindOf(config) === "BANNER" && positionOf(config) === "TOP";
const isBottomBanner = (config: Fields) =>
  kindOf(config) === "BANNER" && positionOf(config) === "BOTTOM";
const isDismissable = (config: Fields | undefined) =>
  Boolean(config?.isDismissable);

/** Place an overlay beside the screen, from where it slides in. */
const placeSlide = (element: HTMLElement, config: Fields) => {
  const position = positionOf(config);
  const { width } = containerLook(stylesOf(config));
  for (const side of slides) {
    element.classList.toggle(`hs-cta-${side}`, side === position);
  }
  element.style.transform = position.endsWith("LEFT")
    ? `translateX(-${width})`
    : `translateX(calc(100% + ${width}))`;
};
const containerOf = (config: Fields, id: number) => {
  const kind = kindOf(config);
  const element = node("div", { id: `hs-overlay-cta-${id}` });
  if (isFloating(config)) {
    element.className = "hs-cta-floating";
  } else if (kind === "MODAL") {
    element.className = "hs-cta-modal";
    element.setAttribute("role", "dialog");
    element.setAttribute("aria-modal", "true");
  } else if (kind === "BANNER") {
    element.className = `hs-cta-banner hs-cta-${positionOf(config)}`;
  } else {
    element.className = "hs-cta-slide";
    element.setAttribute("role", "dialog");
    placeSlide(element, config);
  }
  return element;
};

/** Show calls to action above the page: dialogs, banners, slide-ins and buttons. */
export const createOverlays = (host: OverlayHost) => {
  const { broadcast, configs, frequencies, place, signal } = host;
  const overlays = new Map<number, Overlay>();
  const slots = new Map<number, string>();
  const triggers = new Map<number, AbortController>();
  const buttons = new Map<number, Pressed[]>();
  let shownModal: number | undefined;
  let bottomBanner: ResizeObserver | undefined;

  const layers = createLayers(signal);
  const chat = followChat(host.page, layers.setChatMargin, signal);
  const removeTriggers = (id: number) => {
    triggers.get(id)?.abort();
    triggers.delete(id);
  };
  const close = (id: number) => {
    const overlay = overlays.get(id);
    if (!overlay) {
      return;
    }
    const { config, element } = overlay;
    if (isTopBanner(config)) {
      layers.unpush();
    }
    if (isBottomBanner(config) && overlay.isOpen) {
      bottomBanner?.disconnect();
      chat.clearOffset();
    }
    if (kindOf(config) === "MODAL") {
      layers.hideBackdrop();
    }
    overlay.isOpen = false;
    element.classList.remove("hs-cta-open");
    if (id === shownModal) {
      shownModal = undefined;
    }
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    broadcast(id, { payload: {}, type: "HS_CTA_HAS_CLOSED" });
    host.closed(id);
  };
  const open = async (id: number, isPressed = false) => {
    const overlay = overlays.get(id);
    if (!overlay) {
      return;
    }
    const { config, element, frame } = overlay;
    const push = () => {
      if (isTopBanner(config)) {
        layers.push(element.clientHeight);
      }
    };
    push();
    if (isPressed && kindOf(config) === "MODAL") {
      element.classList.add("hs-cta-pressed");
    }
    await frame.ready;
    if (signal.aborted || overlays.get(id) !== overlay) {
      return;
    }
    frame.show();
    element.classList.add("hs-cta-embed__loaded", "hs-cta-open");
    overlay.isOpen = true;
    push();
    if (isBottomBanner(config)) {
      bottomBanner?.disconnect();
      bottomBanner = new ResizeObserver(() =>
        chat.setOffset(element.offsetHeight)
      );
      bottomBanner.observe(element);
    }
    if (kindOf(config) === "MODAL") {
      frame.element.focus();
      shownModal = id;
      layers.showBackdrop();
    }
    host.viewed(id);
    broadcast(id, { payload: {}, type: "HS_CTA_SHOWING_CTA" });
  };
  const toggle = (id: number) => {
    if (overlays.get(id)?.isOpen) {
      close(id);
    } else {
      void open(id, true);
    }
  };

  const create = (config: Fields, isCalm = false) => {
    const id = idOf(config);
    if (
      isEmbedded(config) ||
      !["BANNER", "MODAL", "SLIDE_IN"].includes(kindOf(config))
    ) {
      return false;
    }
    const element = containerOf(config, id);
    element.classList.toggle("hs-cta-calm", isCalm);
    const frame = createCtaFrame({
      address: frameAddress(place, id, config),
      container: element,
      hear(type, payload) {
        const styles = fieldsOf(payload.containerStyles);
        const isChanged = isVariable(config) && Object.keys(styles).length > 0;
        if (type === "HS_CTA_STARTED" && isChanged) {
          const variant = { ...config, containerStyles: styles };
          frame.setResizing(followsContent(styles));
          applyLook(frame, element, variant);
          if (element.classList.contains("hs-cta-slide")) {
            placeSlide(element, variant);
          }
        }
        if (type === "HS_CTA_NEW_HEIGHT" && isTopBanner(config)) {
          layers.setPushHeight(Number(payload.height));
        }
        if (type === "HS_CTA_CLOSE_INTERACTIVE") {
          close(id);
        }
        host.hear(type, payload);
      },
      id,
      isResizing: followsContent(stylesOf(config)),
      label: "Popup CTA",
      signal,
      srcdoc: textOf(config.srcdoc),
    });
    applyLook(frame, element, config);
    const unregister = host.register(id, frame);
    overlays.set(id, {
      config,
      element,
      frame,
      isOpen: false,
      remove() {
        unregister();
        frame.remove();
        element.remove();
      },
    });
    const isInTopLayer =
      kindOf(config) === "MODAL" ||
      (kindOf(config) === "SLIDE_IN" &&
        !isFloating(config) &&
        Boolean(config.isActiveAbTest));
    layers.attach(
      element,
      isInTopLayer ? "TOP" : positionOf(config),
      isFloating(config) ? "corner" : "layer"
    );
    return true;
  };
  const isFree = (config: Fields, except?: number) => {
    const slot = slotOf(config, place.visit().isMobile);
    return (
      slot !== undefined &&
      ![...slots].some(([id, taken]) => id !== except && taken === slot)
    );
  };
  /** Prepare a call to action for the visitor, and wait for its triggers. */
  const prepare = (config: Fields) => {
    const id = idOf(config);
    const isResting = frequencies.isResting(config, id) && !buttons.has(id);
    if (isResting || !isFree(config) || !create(config)) {
      return;
    }
    slots.set(id, slotOf(config, place.visit().isMobile) ?? "");
    const controller = new AbortController();
    signal.addEventListener("abort", () => controller.abort(), {
      once: true,
      signal: controller.signal,
    });
    triggers.set(id, controller);
    followTriggers(
      fieldsOf(config.triggers),
      (trigger) => {
        if (!frequencies.isResting(config, id)) {
          host.triggered(id, trigger);
          void open(id);
          removeTriggers(id);
        }
      },
      controller.signal
    );
  };
  const remove = (id: number) => {
    close(id);
    overlays.get(id)?.remove();
    overlays.delete(id);
    slots.delete(id);
    removeTriggers(id);
  };

  layers.backdrop.addEventListener(
    "click",
    () => {
      const config = configs.get(shownModal ?? Number.NaN);
      if (
        shownModal !== undefined &&
        config &&
        stylesOf(config).closeOnOverlayClick
      ) {
        close(shownModal);
      }
    },
    { signal }
  );
  document.addEventListener(
    "keydown",
    ({ key }) => {
      if (key === "Escape" && shownModal !== undefined) {
        close(shownModal);
      }
    },
    { signal }
  );
  window.addEventListener(
    "message",
    (event) => {
      const { id, type } = fieldsOf(event.data);
      if (type === "HS_DISPLAY_CALL_TO_ACTION" && host.isTrusted(event)) {
        void open(Number(id));
      }
    },
    { signal }
  );
  signal.addEventListener(
    "abort",
    () => {
      bottomBanner?.disconnect();
      for (const { remove: discard } of overlays.values()) {
        discard();
      }
      for (const { remove: release } of [...buttons.values()].flat()) {
        release();
      }
    },
    { once: true }
  );

  return {
    /** Open a call to action when a visitor presses one of these elements. */
    addButtons(elements: CtaElements) {
      for (const [id, group] of elements) {
        const pressed = group.map((button) => ({
          button,
          remove: followButton(button, () => toggle(id)),
        }));
        buttons.set(id, [...(buttons.get(id) ?? []), ...pressed]);
      }
    },
    close,
    closeAll() {
      for (const id of slots.keys()) {
        close(id);
      }
    },
    create,
    has: (id: number) => overlays.has(id),
    isDismissable: (id: number) => isDismissable(configs.get(id)),
    lockScroll: layers.lockScroll,
    open,
    prepare,
    /** Remove calls to action for which the visitor no longer qualifies. */
    refresh(audience: readonly Fields[]) {
      for (const [id, slot] of slots) {
        const isWanted = audience.some((config) => idOf(config) === id);
        const hasRival = audience.some(
          (config) =>
            idOf(config) !== id &&
            slotOf(config, place.visit().isMobile) === slot
        );
        if (!isWanted || hasRival) {
          remove(id);
        }
      }
      for (const config of [...audience].toReversed()) {
        prepare(config);
      }
    },
    /** Forget buttons that have left the page. */
    removeLostButtons() {
      const lost: HTMLElement[] = [];
      for (const [id, group] of buttons) {
        const kept = group.filter((pressed) => {
          if (!pressed.button.isConnected) {
            pressed.remove();
            lost.push(pressed.button);
          }
          return pressed.button.isConnected;
        });
        if (kept.length > 0) {
          buttons.set(id, kept);
        } else {
          buttons.delete(id);
        }
      }
      return lost;
    },
    toggle,
  };
};
