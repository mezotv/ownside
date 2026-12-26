import { parseFields, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import type { CenterConfig } from "./kc-config.js";
import { drawing } from "./kc-drawings.js";
import { onPress } from "./kc-stage.js";

const closedLabel =
  "Open the Knowledge Center, with help articles and tips for this page.";
const openLabel = "Close the Knowledge Center.";
const placeKey = "px.kc.position";
const leastMove = 4;

interface Point {
  x: number;
  y: number;
}
const middle: Point = { x: 0, y: 0 };
/** Where a person has dragged this button before, from its usual place. */
const readPlace = (id: string): Point => {
  const kept = parseFields(window.localStorage.getItem(placeKey) ?? undefined);
  const x = Number(kept?.x);
  const y = Number(kept?.y);
  return kept?.kcId === id && Number.isFinite(x + y) ? { x, y } : middle;
};
const within = (value: number, least: number, most: number) =>
  Math.max(Math.min(value, most), least);

interface LauncherEvents {
  onMove: () => void;
  onToggle: () => void;
}
/** The button on the page that opens the knowledge center. */
export class Launcher {
  readonly node: HTMLElement;
  readonly button: HTMLButtonElement;
  readonly #bubble: HTMLElement | undefined;
  readonly #config: CenterConfig;
  readonly #count: HTMLElement;
  readonly #events: LauncherEvents;
  #wasDragged = false;
  #place: Point;
  constructor(
    config: CenterConfig,
    events: LauncherEvents,
    signal: AbortSignal
  ) {
    const { bubble, launcher } = config;
    this.#config = config;
    this.#events = events;
    this.#place = launcher.isDraggable ? readPlace(config.id) : middle;
    this.button = element("button", {
      "aria-expanded": "false",
      class: "px-widget-icon-frame",
      type: "button",
    });
    this.#count = element("span", {
      "aria-label": "Knowledge Center Bot notification count",
      class: "count",
    });
    this.node = element(
      "div",
      { class: launcher.isLeft ? "starter left" : "starter" },
      this.button,
      this.#count
    );
    this.node.style.bottom = `${launcher.vertical}px`;
    this.node.style[launcher.isLeft ? "left" : "right"] =
      `${launcher.horizontal}px`;
    if (bubble) {
      this.#bubble = this.#bubbleOf(textOf(bubble.content) ?? "");
      this.node.append(this.#bubble);
    }
    onPress(this.button, () => {
      if (this.#wasDragged) {
        this.#wasDragged = false;
        return;
      }
      this.hideBubble();
      events.onToggle();
    });
    if (launcher.isDraggable) {
      this.button.addEventListener("pointerdown", (event) => this.#drag(event));
      window.addEventListener("resize", () => this.#move(this.#place), {
        signal,
      });
    }
    this.show(false, 0);
    this.#shift(this.#place);
  }
  #bubbleOf(text: string) {
    const close = element("button", {
      "aria-label": "Close speech bubble",
      class: "tool",
      type: "button",
    });
    close.append(drawing("close"));
    onPress(close, () => this.hideBubble());
    return element(
      "div",
      { class: "speech" },
      element("span", {}, text),
      close
    );
  }
  hideBubble() {
    this.#bubble?.remove();
  }
  show(isOpen: boolean, count: number) {
    const { icons, notifications } = this.#config;
    this.#count.hidden = !notifications || count === 0;
    this.#count.textContent = count > 99 ? "99+" : String(count);
    this.button.ariaLabel = isOpen ? openLabel : closedLabel;
    this.button.ariaExpanded = String(isOpen);
    const picture = icons.get(isOpen ? "BADGE_CLOSE" : "BADGE");
    this.button.replaceChildren(
      picture
        ? element("img", { alt: "", class: "drawing", src: picture })
        : drawing(isOpen ? "close" : "help")
    );
  }
  #shift({ x, y }: Point) {
    this.#place = { x, y };
    this.node.style.transform = x || y ? `translate(${x}px, ${y}px)` : "";
  }
  /** Move the button as far as the window allows. */
  #move({ x, y }: Point) {
    const { bottom, left, right, top } = this.node.getBoundingClientRect();
    const { x: fromX, y: fromY } = this.#place;
    this.#shift({
      x: within(x, fromX - left, fromX + window.innerWidth - right),
      y: within(y, fromY - top, fromY + window.innerHeight - bottom),
    });
    this.#events.onMove();
  }
  #drag({ button, clientX, clientY, pointerId }: PointerEvent) {
    if (button !== 0) {
      return;
    }
    const start = this.#place;
    const ending = new AbortController();
    const { signal } = ending;
    this.#wasDragged = false;
    this.button.addEventListener(
      "pointermove",
      (event) => {
        const across = event.clientX - clientX;
        const down = event.clientY - clientY;
        if (this.#wasDragged || Math.hypot(across, down) >= leastMove) {
          if (!this.#wasDragged) {
            this.button.setPointerCapture(pointerId);
          }
          this.#wasDragged = true;
          this.hideBubble();
          this.#move({ x: start.x + across, y: start.y + down });
        }
      },
      { signal }
    );
    const stop = () => {
      ending.abort();
      if (this.#wasDragged) {
        window.localStorage.setItem(
          placeKey,
          JSON.stringify({ ...this.#place, kcId: this.#config.id })
        );
      }
    };
    window.addEventListener("pointerup", stop, { signal });
    window.addEventListener("pointercancel", stop, { signal });
  }
}
