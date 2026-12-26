import { later } from "@ownside/core/client";

import type { EngagementHost } from "./engagement.js";
import type { Across, Anchoring, Down } from "./kc-config.js";
import { targetOf } from "./nodes.js";
import { findAnywhere } from "./selectors.js";
import { standInOf } from "./stand-in.js";
import { isShown } from "./visibility.js";

const batchTime = 300;
const pause = 500;
const pressing = ["dblclick", "mousedown", "mouseover"] as const;
/** The container cannot go inside of these, so it goes beside them. */
const childless = new Set(["br", "img", "input", "select", "textarea"]);

const share: Record<Across | Down, number> = {
  BOTTOM: 1,
  CENTER: 0.5,
  LEFT: 0,
  MIDDLE: 0.5,
  RIGHT: 1,
  TOP: 0,
};
/** Without space on one axis, the panel goes to the start of that axis. */
const fitted = (start: number, length: number, space: number) =>
  start >= 0 && start + length <= space ? start : 0;
/** Where in the window a panel beside an element belongs. */
export const pointBeside = (
  element: Element,
  { height, width }: { height: number; width: number },
  { align, offset, point }: Anchoring
) => {
  const area = element.getBoundingClientRect();
  const across = area.left + area.width * share[point.across] + offset.left;
  const down = area.top + area.height * share[point.down] + offset.top;
  return {
    left: fitted(
      across - (align.across === "RIGHT" ? width : 0),
      width,
      window.innerWidth
    ),
    top: fitted(
      down - (align.down === "BOTTOM" ? height : 0),
      height,
      window.innerHeight
    ),
  };
};
/** Put the container of a knowledge center where its panel can open. */
export const placeContainer = (
  container: HTMLElement,
  element: Element,
  { kind, zIndex }: Anchoring,
  root: HTMLElement
) => {
  // Nothing can go inside of an element that is in a frame.
  const isInside = kind === "injection" && !standInOf(element);
  const { style } = container;
  style.position = isInside ? "relative" : "absolute";
  style.left = "0px";
  style.top = "0px";
  style.width = "0px";
  style.height = "0px";
  style.zIndex = String(zIndex);
  const beside = childless.has(element.localName)
    ? element.parentElement
    : element;
  const parent = isInside ? beside : root;
  if (parent && container.parentElement !== parent) {
    parent.append(container);
  }
};

export const containerId = "apt-widget";
/** Whether the page has removed the container, for example with its element. */
const hasLostContainer = (records: MutationRecord[]) =>
  records.some(({ removedNodes }) =>
    [...removedNodes].some(
      (node) =>
        node instanceof Element &&
        (node.id === containerId ||
          node.querySelector(`#${containerId}`) !== null)
    )
  ) && document.querySelector(`#${containerId}`) === null;

export interface AnchorEvents {
  /** The element is on the page, for the first time or again. */
  onFound: (element: Element) => void;
  /** The element or the container has been removed. */
  onGone: () => void;
  onHide: () => void;
  onPress: () => void;
}
/** Follows the element that opens a knowledge center. */
export class AnchorWatch {
  readonly #anchor: Anchoring;
  readonly #events: AnchorEvents;
  readonly #host: EngagementHost;
  readonly #signal: AbortSignal;
  #cancelLook: (() => void) | undefined;
  #element: Element | undefined;
  #isLoaded = false;
  #pressing = new AbortController();
  constructor(
    host: EngagementHost,
    anchor: Anchoring,
    events: AnchorEvents,
    signal: AbortSignal
  ) {
    this.#anchor = anchor;
    this.#events = events;
    this.#host = host;
    this.#signal = signal;
    this.#listen();
    later(signal, host.settings.number("embeddedBotDelay"), () => {
      this.#look();
      this.#observe();
    });
  }
  /** From now on, pressing the element opens the knowledge center. */
  loaded() {
    this.#isLoaded = true;
  }
  #listen() {
    const usesShadowDom = this.#host.settings.is("usesShadowDom");
    const options = { capture: true, signal: this.#signal };
    const own = (event: Event) => {
      const target = targetOf(event, usesShadowDom);
      const isOwn =
        target &&
        this.#element?.contains(target) &&
        !target.closest(`#${containerId}`);
      return Boolean(isOwn);
    };
    document.addEventListener(
      "click",
      (event) => {
        if (own(event)) {
          event.preventDefault();
          event.stopImmediatePropagation();
          if (this.#isLoaded) {
            this.#events.onPress();
          }
        }
      },
      options
    );
    for (const name of pressing) {
      document.addEventListener(
        name,
        (event) => {
          if (!this.#isLoaded && own(event)) {
            event.preventDefault();
            event.stopImmediatePropagation();
          }
        },
        options
      );
    }
  }
  #observe() {
    let cancelBatch: (() => void) | undefined;
    const observer = new MutationObserver((records) => {
      if (hasLostContainer(records)) {
        this.#events.onGone();
        return;
      }
      const isRelevant = records.some(({ target, type }) => {
        const names =
          target instanceof Element
            ? `${target.id} ${target.getAttribute("class") ?? ""}`
            : "";
        return type === "childList" || !names.includes("apt");
      });
      if (isRelevant) {
        cancelBatch?.();
        cancelBatch = later(this.#signal, batchTime, () => this.lookAgain());
      }
    });
    observer.observe(this.#host.settings.root, {
      attributeFilter: ["class", "style"],
      attributes: true,
      childList: true,
      subtree: true,
    });
    this.#signal.addEventListener("abort", () => observer.disconnect(), {
      once: true,
    });
    const stop = this.#host.hub.on("pageview", () => {
      if (this.#isInside && this.#element && !this.#element.isConnected) {
        this.#events.onGone();
        return;
      }
      this.#events.onHide();
      this.lookAgain();
    });
    this.#signal.addEventListener("abort", stop, { once: true });
    const stopFrames = this.#host.hub.on("frameElement", () => this.#look());
    this.#signal.addEventListener("abort", stopFrames, { once: true });
  }
  get #isInside() {
    return this.#anchor.kind === "injection";
  }
  lookAgain() {
    this.#cancelLook?.();
    this.#cancelLook = later(this.#signal, pause, () => this.#look());
  }
  #look() {
    const found = findAnywhere(this.#anchor.element, this.#host.settings);
    if (found !== this.#element) {
      this.#pressing.abort();
      this.#pressing = new AbortController();
      if (found) {
        standInOf(found)?.watch(
          "ELEMENT_CLICK",
          () => {
            if (this.#isLoaded) {
              this.#events.onPress();
            }
          },
          AbortSignal.any([this.#signal, this.#pressing.signal])
        );
      }
    }
    if (found && (this.#isInside || isShown(found))) {
      this.#element = found;
      this.#events.onFound(found);
    } else {
      this.#element = undefined;
      this.#events.onHide();
    }
  }
}
