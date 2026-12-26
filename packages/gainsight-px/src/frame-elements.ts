import { every } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { fieldsOf } from "@ownside/core/values";

import { names, selectorOf } from "./frame-messages.js";
import type { Frame, FrameRegistry } from "./frame-registry.js";
import type { Hub } from "./hub.js";
import type { ElementRule } from "./selectors.js";
import { useStandIn } from "./stand-in.js";

const pause = 500;
/** After this time without interest, a rule is no longer followed. */
const patience = 30_000;
interface Followed {
  /** Whether the element is gone for now. The one that stands for it stays. */
  isGone: boolean;
  area: { height: number; left: number; top: number; width: number };
  element: HTMLElement;
  frame: Frame;
  holder: Element;
}
interface Wanted {
  followed?: Followed | undefined;
  isAsking: boolean;
  rule: ElementRule;
  usedAt: number;
}

const createElement = () => {
  const element = document.createElement("div");
  element.className = "apt-frame-element";
  element.style.cssText = "position:fixed;pointer-events:none;";
  return element;
};
/** Put a stand-in where the element of the frame shows. */
const lieOver = ({ area, element, holder }: Followed) => {
  const { left, top } = holder.getBoundingClientRect();
  const { style } = element;
  style.left = `${left + area.left}px`;
  style.top = `${top + area.top}px`;
  style.width = `${area.width}px`;
  style.height = `${area.height}px`;
};
const stateOf = ({ followed }: Wanted) =>
  followed && !followed.isGone ? JSON.stringify(followed.area) : "";
const areaOf = ({ height, left, top, width }: Fields) => ({
  height: Number(height),
  left: Number(left),
  top: Number(top),
  width: Number(width),
});

/**
 * Finds elements inside of frames. Each gets an empty element in the page that lies
 * over it, so that engagements can treat it like any other element.
 */
export class FrameElements {
  readonly #box = document.createElement("div");
  readonly #hub: Hub;
  readonly #registry: FrameRegistry;
  readonly #signal: AbortSignal;
  readonly #wanted = new Map<string, Wanted>();
  constructor(registry: FrameRegistry, hub: Hub, signal: AbortSignal) {
    this.#hub = hub;
    this.#registry = registry;
    this.#signal = signal;
    every(signal, pause, () => this.#lookAgain());
    const options = { capture: true, passive: true, signal };
    window.addEventListener("scroll", this.#moveAll, options);
    window.addEventListener("resize", this.#moveAll, options);
    signal.addEventListener("abort", () => this.#box.remove(), { once: true });
  }
  /** The element for a rule, once a frame has said that it is there. */
  find(rule: ElementRule): Element | undefined {
    if (this.#registry.isEmpty) {
      return;
    }
    const key = JSON.stringify(rule);
    const known = this.#wanted.get(key);
    if (known) {
      known.usedAt = Date.now();
      return known.followed?.isGone ? undefined : known.followed?.element;
    }
    const wanted = { isAsking: false, rule, usedAt: Date.now() };
    this.#wanted.set(key, wanted);
    void this.#look(wanted);
  }
  /** Forget every element, for example with the visitor. */
  clear() {
    this.#wanted.clear();
    this.#box.replaceChildren();
    this.#box.remove();
  }
  readonly #moveAll = () => {
    for (const { followed } of this.#wanted.values()) {
      if (followed) {
        lieOver(followed);
      }
    }
  };
  #lookAgain() {
    for (const [key, wanted] of this.#wanted) {
      if (Date.now() - wanted.usedAt > patience) {
        // Whoever still needs the element asks for it again.
        this.#hub.emit("frameElement");
        if (Date.now() - wanted.usedAt > patience) {
          wanted.followed?.element.remove();
          this.#wanted.delete(key);
        }
      } else {
        void this.#look(wanted);
      }
    }
  }
  async #look(wanted: Wanted) {
    if (wanted.isAsking) {
      return;
    }
    wanted.isAsking = true;
    const before = stateOf(wanted);
    const found = await this.#locate(wanted.rule);
    wanted.isAsking = false;
    if (
      this.#signal.aborted ||
      !this.#wanted.has(JSON.stringify(wanted.rule))
    ) {
      return;
    }
    if (!found) {
      if (wanted.followed) {
        wanted.followed.isGone = true;
      }
    } else if (wanted.followed?.frame === found.frame) {
      wanted.followed.isGone = false;
      wanted.followed.area = found.area;
      lieOver(wanted.followed);
    } else {
      wanted.followed?.element.remove();
      wanted.followed = this.#follow(wanted.rule, found);
    }
    if (before !== stateOf(wanted)) {
      this.#hub.emit("frameElement");
    }
  }
  /** Ask which frame has the element, and then where it is in the page. */
  async #locate(rule: ElementRule) {
    const elementSelector = selectorOf(rule);
    const answers = await this.#registry.ask(names.exists, {
      elementSelector,
      returnAttributes: false,
      scrollToElement: false,
    });
    const id = answers.find(
      ({ content }) => content.exist && content.isVisible
    )?.frame;
    const frame = this.#registry.all.find((item) => item.id === id);
    if (!frame) {
      return;
    }
    const [place] = await this.#registry.ask(
      names.locate,
      { elementSelector },
      { only: frame }
    );
    const holder = place && this.#registry.holderOf(place.source);
    return holder
      ? { area: areaOf(fieldsOf(place.content.elementRect)), frame, holder }
      : undefined;
  }
  #follow(
    rule: ElementRule,
    found: Omit<Followed, "element" | "isGone">
  ): Followed {
    const element = createElement();
    const followed = { ...found, element, isGone: false };
    const elementSelector = selectorOf(rule);
    useStandIn(element, {
      holder: found.holder,
      scroll: () => {
        void this.#registry.ask(
          names.exists,
          { elementSelector, returnAttributes: false, scrollToElement: true },
          { only: found.frame }
        );
      },
      watch: (nextStepTrigger, onUsed, signal) => {
        this.#registry.follow(
          found.frame,
          names.watch,
          { elementSelector, nextStepTrigger },
          onUsed,
          signal
        );
        signal.addEventListener(
          "abort",
          () => this.#registry.tell(names.drop, {}, found.frame),
          { once: true }
        );
      },
    });
    lieOver(followed);
    // Outside of the body, the element is no change of the page.
    document.documentElement.append(this.#box);
    this.#box.append(element);
    return followed;
  }
}
