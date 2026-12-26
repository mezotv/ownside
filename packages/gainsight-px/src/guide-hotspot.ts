import { fieldsOf } from "@ownside/core/values";

import { placeByElement, placeWhereItFits } from "./element-placement.js";
import { followElement, isFree, shiftOf, spotOf } from "./guide-follower.js";
import type { Shown, StepScene } from "./guide-scene.js";
import { reportStep, trackClosed } from "./guide-scene.js";
import { elementOf } from "./guide-search.js";
import { layerOf } from "./guide-steps.js";
import { putStyle } from "./scoped-css.js";
import { standInOf } from "./stand-in.js";
import { firstTab, keepFocusOn, onEnter } from "./tabbing.js";
import { isShown } from "./visibility.js";

const highest = 2_147_483_647;
const pause = 500;
const cssOf = ({ step }: StepScene) => {
  const look = fieldsOf(step.fields.hotspotSettings);
  const layer = String(layerOf(step) || highest);
  const size = `${String(look.spotSize)}px`;
  const base = `z-index: ${layer};`;
  const area = `height: ${size}; width: ${size};`;
  const count = String(look.animationCount || "infinite");
  const motion = `animation:apt-hotspot-active ${String(look.animationDuration)}ms ${count} linear;`;
  const delay = `animation-delay: ${String(look.animationDelay || 0)}ms;`;
  const name = ".apt-hotspot-dynamic";
  return [
    `${name} {${base}background-color: ${String(look.spotColor)};${area}}`,
    `${name}:before {${base}box-shadow: 0px 0px 2px 2px ${String(look.animationColor)};${area}${motion} ${delay}}`,
  ].join(" ");
};

/** A blinking spot on an element. People press it to go on. */
export class GuideHotspot implements Shown {
  readonly #controller = new AbortController();
  readonly #scene: StepScene;
  readonly #spot = document.createElement("span");
  constructor(scene: StepScene, element: Element) {
    this.#scene = scene;
    const { settings, signal } = scene.tools.host;
    signal.addEventListener("abort", () => this.close(), {
      once: true,
      signal: this.#controller.signal,
    });
    putStyle(cssOf(scene), "apt-hotspot-style", settings);
    const spot = this.#spot;
    spot.className = "apt-hotspot-element apt-hotspot-dynamic";
    spot.dataset.aptDisableSelector = "true";
    spot.style.display = isShown(element) ? "block" : "none";
    settings.root.append(spot);
    this.#place(element);
    this.#listen(element);
    this.#watch();
    reportStep(scene);
  }
  close() {
    this.#controller.abort();
    this.#spot.remove();
  }
  #place(element: Element) {
    const scene = this.#scene;
    const { settings } = scene.tools.host;
    const { signal } = this.#controller;
    const spot = this.#spot;
    const wanted = spotOf(scene);
    const options = {
      isForced: isFree(scene),
      isPoint: true,
      shift: shiftOf(scene),
    };
    const isPlaced =
      wanted && placeByElement(spot, element, wanted, options, settings);
    if (wanted) {
      followElement(scene, spot, {
        onVisible: (isVisible) => {
          spot.style.display = isVisible ? "block" : "none";
        },
        signal,
      });
    }
    if (!isPlaced) {
      placeWhereItFits(spot, element, options, settings);
    }
  }
  #listen(element: Element) {
    const { moves, step } = this.#scene;
    const { signal } = this.#controller;
    const press = () => {
      this.close();
      moves.forward();
      trackClosed(this.#scene);
    };
    this.#spot.tabIndex = firstTab;
    this.#spot.addEventListener("click", press, { signal });
    keepFocusOn(this.#spot, signal);
    onEnter(this.#spot, press, signal);
    if (fieldsOf(step.fields.hotspotSettings).elementClickTrigger) {
      standInOf(element)?.watch("ELEMENT_CLICK", press, signal);
      element.addEventListener("click", press, { signal });
      element.addEventListener("contextmenu", press, { signal });
    }
  }
  /** Take the spot away once its element is gone. */
  #watch() {
    const { step, tools } = this.#scene;
    const { hub, settings } = tools.host;
    const { signal } = this.#controller;
    const check = () => {
      const element = elementOf(step, settings);
      if (!signal.aborted && !(element && isShown(element))) {
        this.close();
        tools.finish("IN_APP_GUIDE");
      }
    };
    const timer = setInterval(check, pause);
    const stop = hub.on("pageview", () => setTimeout(check, pause));
    signal.addEventListener(
      "abort",
      () => {
        clearInterval(timer);
        stop();
      },
      { once: true }
    );
  }
}
