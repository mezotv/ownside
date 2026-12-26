import { textOf } from "@ownside/core/values";

import { withOpacity } from "./colors.js";
import { contentOf } from "./content-markup.js";
import { connectButtons } from "./custom-buttons.js";
import type { Spot } from "./element-placement.js";
import {
  placeByElement,
  placeWhereItFits,
  pointArrow,
} from "./element-placement.js";
import { followElement, isFree, shiftOf, spotOf } from "./guide-follower.js";
import { GuideFooter } from "./guide-footer.js";
import { closeFromOutside } from "./guide-outside.js";
import { addShadow, paintPopup, styleGuide } from "./guide-popup-style.js";
import type { Shown, StepScene } from "./guide-scene.js";
import { isSingleWithSnooze, reportStep, trackClosed } from "./guide-scene.js";
import {
  coversPage,
  hidesButtons,
  keepsStill,
  layerOf,
  overlayOf,
} from "./guide-steps.js";
import {
  hasElementTrigger,
  watchElement,
  watchTyping,
} from "./guide-triggers.js";
import { announceLinks, trackedContent } from "./links.js";
import type { Modal } from "./modal.js";
import { placeInWindow } from "./placement.js";
import type { Settings } from "./settings.js";
import { standInOf } from "./stand-in.js";
import { assignTabs, firstTab, holdFocus } from "./tabbing.js";

const closeClass = "aptr-engagement-close-btn";
const placeholder = "PX_STEP_ID_PLACEHOLDER";
const pixels = (value: number) => `${value}px`;
const isBar = ({ step }: StepScene) =>
  step.type === "DIALOG" && step.fields.dialogViewType === "BAR";
const footerMarkup = ({ engagement }: StepScene, settings: Settings) =>
  contentOf(textOf(engagement.content.footer) ?? "", settings)
    .firstElementChild;

/** Pages with a strict policy take styles only from sheets with a nonce. */
const makeStrict = (root: ParentNode, id: string, settings: Settings) => {
  if (!settings.is("strictCSP") || !settings.text("cssNonce")) {
    return;
  }
  for (const element of root.querySelectorAll("[style]")) {
    element.removeAttribute("style");
  }
  for (const sheet of root.querySelectorAll(".px-step-style-tag-csp")) {
    sheet.textContent = (sheet.textContent ?? "").replaceAll(placeholder, id);
  }
};
const classesOf = ({ isLast, step, steps }: StepScene) => {
  const dialogs = steps.filter(({ type }) => type === "DIALOG");
  const names = {
    "px-dialog-container": step.type === "DIALOG",
    "px-end-guide-dialog": step.sequence === dialogs.at(-1)?.sequence,
    "px-first-step": step.sequence === steps[0]?.sequence,
    "px-last-step": isLast,
    "px-start-guide-dialog": step.sequence === dialogs[0]?.sequence,
    "px-tooltip-container": step.type === "TOOLTIP",
  };
  return Object.entries(names)
    .filter(([, isOn]) => isOn)
    .map(([name]) => name);
};
/** Write the title, the content and the footer of a step. */
const buildContent = (scene: StepScene) => {
  const { engagement, step, tools } = scene;
  const { host, reporter } = tools;
  const { settings } = host;
  const { fields, id } = step;
  const root = document.createElement("div");
  root.className = "apt-step-content apt-sdk";
  root.id = `step-${id}`;
  root.classList.add(...classesOf(scene));
  const wrapper = document.createElement("div");
  wrapper.className = "apt-guide-content-wrapper";
  const inner = document.createElement("div");
  inner.className = "apt-step-wrapper";
  const read = (html: string) =>
    trackedContent(html, engagement, reporter, settings, step);
  inner.append(read(textOf(fields.content) ?? ""));
  makeStrict(inner, id, settings);
  const tab = assignTabs(inner, firstTab + 1);
  const isNewEditor = inner.querySelector("#px-editor-v2-content") !== null;
  const title = textOf(fields.titleHtml);
  if (title && fields.showTitle && !isNewEditor) {
    const heading = document.createElement("div");
    heading.append(read(title));
    wrapper.append(heading);
  }
  if (step.type === "TOOLTIP" && !title && !isNewEditor) {
    wrapper.classList.add(
      hidesButtons(step)
        ? "apt-guide-tooltip-content"
        : "apt-guide-tooltip-content-navigation"
    );
  }
  wrapper.append(inner);
  root.append(wrapper);
  const footer = footerMarkup(scene, settings);
  if (footer) {
    root.append(footer);
  }
  return { root, tab, wrapper };
};

/** A dialog or a tooltip that shows one step of a guide. */
export class GuidePopup implements Shown {
  readonly #modal: Modal;
  readonly #scene: StepScene;
  readonly #wrapper: HTMLElement;
  #isSilent = false;
  constructor(scene: StepScene) {
    this.#scene = scene;
    const { step, tools } = scene;
    const { root, tab, wrapper } = buildContent(scene);
    this.#wrapper = wrapper;

    this.#modal = tools.modals.open({
      closeClasses: [
        closeClass,
        "px-close-button",
        `aptr-step-close-button-${step.id}`,
      ],
      content: root,
      onClosed: () => trackClosed(scene),
      onClosing: () => this.#beforeClosing(),
    });
    this.#prepare();
    styleGuide(this.#modal, scene.engagement, step, tools.host.settings);
    this.#connect(tab);
    this.#place();
    this.#finish();
  }
  get #root() {
    return this.#scene.tools.host.settings.root;
  }
  close(isSilent: boolean) {
    this.#isSilent = isSilent;
    this.#modal.close();
  }
  #beforeClosing() {
    const { engagement, moves, onClosing, overlay } = this.#scene;
    const { step } = moves;
    if (!this.#isSilent || !step || !keepsStill(engagement, step)) {
      this.#root.classList.remove("apt-vex", "apt-non-scroll");
    }
    overlay.hide();
    onClosing(this.#isSilent);
  }
  #prepare() {
    const { engagement, step } = this.#scene;
    const { content: box, overlay, root } = this.#modal;
    root.style.display = "none";
    root.dataset.aptIgnoreVisible = "true";
    root.classList.add("apt-popup-disable-overlay");
    box.dataset.aptDisableSelector = "true";
    box.classList.add(
      "apt-guide-popup",
      "guide-initial-position",
      "apt-popup-content-disable-overlay",
      "px-engagement-wrapper-guide",
      "px-engagement-wrapper"
    );
    const own = layerOf(step);
    const layer = own || engagement.content.zIndex;
    if (layer) {
      root.style.zIndex = String(layer);
      box.style.zIndex = String(layer);
    }
    if (own) {
      overlay.style.zIndex = String(own);
    }
  }
  #connect(tab: number) {
    const { element, engagement, index, isLast, moves, routes, step, tools } =
      this.#scene;
    const { host, reporter } = tools;
    const { closeButton, content: box, root, signal } = this.#modal;
    const { settings } = host;
    const { navigation } = step;
    const footer = new GuideFooter(box, tab, {
      engagement,
      index,
      isLast,
      moves: {
        back: () =>
          moves.previous(navigation.previousButtonAction === "HISTORY_BACK"),
        end: () => moves.close(),
        next: () => moves.forward(),
        restart: () => moves.startOver(routes.isInPage),
        skip: () => moves.stop(),
        snooze: () => {
          reporter.snooze(engagement, step);
          moves.stop();
        },
      },
      settings,
      signal,
      step,
    });
    footer.count();
    paintPopup(this.#modal, engagement.content, step);
    footer.applyVisibility();
    closeButton.addEventListener("click", () => moves.leave(), { once: true });
    document.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          moves.leave();
        }
      },
      { signal }
    );
    if (step.fields.shadow) {
      addShadow(box, step.fields.shadowSettings);
    }
    footer.addExtras();
    footer.connect();
    if (!hidesButtons(step)) {
      connectButtons(
        root,
        engagement,
        { place: step, settings: step.fields },
        { guide: moves, routes, tools },
        signal
      );
    }
    if (!element) {
      return;
    }
    closeFromOutside({
      close: () => moves.stop(),
      element,
      engagement,
      hub: host.hub,
      settings,
      signal,
      step,
    });
    const trigger = String(step.navigation.nextStepTrigger);
    if (!standInOf(element) || trigger === "INPUT_TEXT_COMPLETION") {
      watchTyping(element, () => moves.forward(), signal);
    }
    if (hasElementTrigger(step)) {
      watchElement(trigger, element, settings, () => moves.pass(), signal);
    }
  }
  #place() {
    const scene = this.#scene;
    const { element, step } = scene;
    const { content: box, root } = this.#modal;
    if (isBar(scene)) {
      box.style.position = "absolute";
      box.classList.add("apt-dialog-bar");
      box.style.width = "100%";
    }
    root.style.display = "block";
    if (element) {
      box.style.display = "block";
      this.#placeTooltip(element);
      return;
    }
    if (step.fields.autoHeight) {
      this.#limitHeight();
    }
    if (isBar(scene)) {
      this.#placeBar();
      return;
    }
    const { horizontal, vertical } = spotOf(scene) ?? {
      horizontal: "center",
      vertical: "center",
    };
    placeInWindow(box, horizontal, vertical, shiftOf(scene));
  }
  /** Long content scrolls, while the footer stays in view. */
  #limitHeight() {
    const { content: box } = this.#modal;
    const footer = box.querySelector(".px-step-navigation, .apt-step-footer");
    const height = footer?.getBoundingClientRect().height ?? 0;
    this.#wrapper.style.maxHeight = `calc(90vh - ${pixels(height)})`;
    this.#wrapper.style.overflowY = "auto";
  }
  #placeBar() {
    const { content: box } = this.#modal;
    const { barOffset, barPosition, positionLeftDelta } =
      this.#scene.step.fields;
    const offset = Number(barOffset) || 0;
    const left = Number(positionLeftDelta) || 0;
    if (barPosition === "TOP") {
      placeInWindow(box, "center", "top", { left, top: offset });
      return;
    }
    placeInWindow(box, "center", "bottom", { left });
    if (barPosition === "BOTTOM") {
      box.style.bottom = pixels(offset);
      box.style.left = "0px";
    }
  }
  #findSpot(element: Element): Spot | undefined {
    const scene = this.#scene;
    const { content: box } = this.#modal;
    const { settings } = scene.tools.host;
    const shift = shiftOf(scene);
    const wanted = spotOf(scene);
    const isForced = isFree(scene);
    if (
      wanted &&
      placeByElement(box, element, wanted, { isForced, shift }, settings)
    ) {
      return wanted;
    }
    return placeWhereItFits(box, element, { isForced, shift }, settings);
  }
  #placeTooltip(element: Element) {
    const scene = this.#scene;
    const { engagement, overlay, step, tools } = scene;
    const { content: box, signal } = this.#modal;
    const spot = this.#findSpot(element);
    if (!spot) {
      return;
    }
    box.classList.add("apt-guide-tooltip");
    const color = textOf(step.fields.backgroundColor) || "#ffffff";
    pointArrow(box, spot, color, tools.host.settings);
    followElement(scene, box, {
      onMoved: () => this.#cover(),
      onVisible: (isVisible) => {
        box.style.display = isVisible ? "block" : "none";
        if (!coversPage(engagement, step)) {
          return;
        }
        if (isVisible) {
          overlay.reveal();
        } else {
          overlay.hide();
        }
      },
      signal,
    });
  }
  /** Darken the page behind the popup, as far as the step asks for it. */
  #cover() {
    const { element, engagement, overlay, step } = this.#scene;
    const { overlay: back, root } = this.#modal;
    const look = overlayOf(engagement, step);
    if (!look) {
      return;
    }
    const isModal = coversPage(engagement, step);
    if (isModal) {
      this.#root.classList.add("apt-non-scroll");
    }
    if (element) {
      overlay.cover(
        element.getBoundingClientRect(),
        isModal ? look : { ...look, color: undefined, padding: 0 },
        root,
        isModal ? Number(layerOf(step)) || 0 : 0
      );
      if (!isModal) {
        overlay.hide();
      }
      return;
    }
    if (isModal) {
      back.style.background = withOpacity(look.color, look.fill / 100);
    }
    back.style.display = isModal ? "block" : "none";
  }
  #finish() {
    const scene = this.#scene;
    const { element, engagement, step, tools } = scene;
    const { content: box, root, signal } = this.#modal;
    this.#cover();
    if (coversPage(engagement, step)) {
      const first = box.querySelector<HTMLElement>("[tabindex]");
      holdFocus(box, first ?? box, signal, element);
    }
    const isWaiting =
      Boolean(step.navigation.showNavigation) && isSingleWithSnooze(scene);
    reportStep(scene, isWaiting);
    announceLinks(root, engagement, tools.host.hub, tools.host.signal, {
      stepId: step.id,
    });
  }
}
