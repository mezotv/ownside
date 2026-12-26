import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { listOf, textOf } from "@ownside/core/values";

import { isDark, withOpacity } from "./colors.js";
import type { EngagementTools, Presenter } from "./engagement-tools.js";
import { addStyles, paintOverlay, settingsOf } from "./engagement-tools.js";
import type { Engagement } from "./engagement.js";
import { isPositive } from "./engagement.js";
import { announceLinks, trackedContent } from "./links.js";
import type { Modal } from "./modal.js";
import { canVisit } from "./navigation.js";
import { placeInWindow } from "./placement.js";
import { findAll } from "./selectors.js";
import type { Settings } from "./settings.js";
import { assignTabs, firstTab, holdFocus, pressWithEnter } from "./tabbing.js";
import { resolveAddress } from "./url-placeholders.js";

const type = "IN_APP_DIALOG";
const second = 1000;
const pixels = (value: Fields[string]) => `${String(value)}px`;
const isNumeric = (value: string) => /^\d+$/u.test(value);

const setHeight = (
  options: Fields,
  box: HTMLElement,
  wrapper: HTMLElement,
  isDesktop: boolean
) => {
  if (!options.isAutoHeight && options.height) {
    box.style.height = pixels(options.height);
    wrapper.style.height = pixels(options.height);
  } else if (options.isAutoHeight && !isDesktop) {
    box.classList.add("apt-auto-height-scroll");
  }
};
const setBackground = (
  { backgroundFill, contentBackground }: Fields,
  box: HTMLElement
) => {
  const color = textOf(contentBackground);
  if (color) {
    box.style.backgroundColor = backgroundFill
      ? withOpacity(color, Number(backgroundFill) / 100)
      : color;
  }
};
const placeBox = (box: HTMLElement, options: Fields, settings: Settings) => {
  const { style } = box;
  const horizontal = String(options.hPosition || "center");
  const given = String(options.vPosition || "center");
  const vertical = given === "middle" ? "center" : given;
  style.position = "absolute";
  if (settings.is("disableEngagementReposition")) {
    style.position = "fixed";
    style.top = "0px";
    style.left = "0px";
  } else {
    placeInWindow(box, horizontal, vertical);
  }
  if (isNumeric(horizontal)) {
    style.left = pixels(horizontal);
  }
  if (isNumeric(vertical)) {
    style.top = pixels(vertical);
  }
};
const placeBar = (
  box: HTMLElement,
  { barOffset, barPosition }: Fields,
  isDesktop: boolean
) => {
  const { style } = box;
  style.position = "fixed";
  box.classList.add("apt-dialog-bar");
  style.width = isDesktop ? "100%" : pixels(window.innerWidth);
  style[barPosition === "TOP" ? "top" : "bottom"] = pixels(barOffset || 0);
};

const visit = (address: string) => {
  const target = resolveAddress(window.location.href, address);
  if (target !== window.location.href && canVisit(target)) {
    window.location.href = target;
  }
};
/** Send people to another page when they close the dialog themselves. */
const redirectAfterClose = (
  { closeUrl, closingAction }: Fields,
  modal: Modal,
  open: (address: string) => void
) => {
  const redirect = () => {
    const address = textOf(closeUrl);
    if (closingAction !== "REDIRECT" || !address) {
      return;
    }
    open(address);
  };
  modal.closeButton.addEventListener("click", redirect, {
    capture: true,
    once: true,
  });
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape") {
        redirect();
      }
    },
    { signal: modal.signal }
  );
};

/** Shows a message above the page, as a bar, or inside an element of the page. */
export class Dialog implements Presenter {
  #modal: Modal | undefined;
  #cancel: (() => void) | undefined;
  readonly #tools: EngagementTools;
  /** A dialog counts as completed once in a session. */
  readonly #completed = new Set<string>();
  constructor(tools: EngagementTools) {
    this.#tools = tools;
  }
  show(engagement: Engagement) {
    const { host, reporter } = this.#tools;
    const options = settingsOf(engagement);
    const wrapper = document.createElement("div");
    wrapper.className = "apt-dialog-content-wrapper";
    const { htmlElements } = engagement.content;
    const html = Array.isArray(htmlElements)
      ? listOf(htmlElements).join(",")
      : String(htmlElements ?? "");
    wrapper.append(trackedContent(html, engagement, reporter, host.settings));
    assignTabs(wrapper, firstTab);
    if (options.embedded) {
      this.#embed(engagement, options, wrapper);
      return;
    }
    this.#cancel = later(
      host.run.signal,
      Number(options.delay || 0) * second,
      () => this.#open(engagement, options, wrapper)
    );
  }
  close() {
    this.#cancel?.();
    if (this.#modal && !this.#modal.signal.aborted) {
      this.#modal.close();
    } else {
      this.#tools.finish(type);
    }
  }
  #complete(engagement: Engagement) {
    const { host, reporter } = this.#tools;
    const session = String(host.visitor.sessionId);
    if (!this.#completed.has(session)) {
      this.#completed.add(session);
      reporter.sendState(engagement, 2);
    }
  }
  #open(engagement: Engagement, options: Fields, wrapper: HTMLElement) {
    const { finish, host, modals, reporter } = this.#tools;
    const { settings } = host;
    const { desktop } = reporter;
    const modal = modals.open({
      content: wrapper,
      isKept: desktop.isOn,
      onClosed: () => {
        settings.root.classList.remove("apt-vex");
        reporter.closed(engagement, true);
      },
      onClosing: () => finish(type),
    });
    this.#modal = modal;
    const { closeButton, content: box, overlay, root, signal } = modal;
    pressWithEnter(signal);
    box.classList.add(
      "apt-dialog-popup",
      "px-engagement-wrapper-dialog",
      "px-engagement-wrapper"
    );
    addStyles(box, engagement.content, settings, {
      own: ".px-engagement-wrapper-dialog",
      shared: ".px-engagement-wrapper",
    });
    box.dataset.aptDisableSelector = "true";
    setHeight(options, box, wrapper, desktop.isOn);
    if (isPositive(options.zIndex)) {
      for (const element of [root, overlay, box]) {
        element.style.zIndex = String(options.zIndex);
      }
    }
    if (options.viewType === "BAR") {
      placeBar(box, options, desktop.isOn);
    } else {
      if (options.width) {
        box.style.width = pixels(options.width);
      }
      placeBox(box, options, settings);
    }
    const isCovering = paintOverlay(modal, options);
    setBackground(options, box);
    if (options.backgroundFill && isDark(options.contentBackground)) {
      closeButton.classList.add("apt-engagement-close-btn-bright");
    }
    this.#listen(engagement, modal);
    if (isCovering) {
      holdFocus(box, box, signal);
    }
    redirectAfterClose(options, modal, (address) => {
      if (!desktop.isOn) {
        visit(address);
      } else if (canVisit(address)) {
        desktop.follow(type, engagement.id, address, true);
      }
    });
    if (options.borderRadius && options.viewType === "DIALOG") {
      box.style.borderRadius = pixels(options.borderRadius);
    }
    this.#complete(engagement);
    announceLinks(root, engagement, host.hub, host.signal);
    const area = box.getBoundingClientRect();
    host.hub.emit("engagementPostRender", {
      engagementId: engagement.id,
      engagementType: type,
      fixedHeight: options.autoHeight ? area.height : options.height,
      fixedWidth: options.width,
      height: area.height,
      width: area.width,
    });
    reporter.drawn(engagement, area);
    if (desktop.isOn) {
      this.#followSize(engagement, options, modal);
    }
    if (isPositive(options.timeout)) {
      later(signal, Number(options.timeout) * second, () => modal.close());
    }
  }
  /** Keep the app informed about the size, and the dialog in its place. */
  #followSize({ id }: Engagement, options: Fields, modal: Modal) {
    const { host, reporter } = this.#tools;
    const { content: box, signal } = modal;
    const announce = () => reporter.desktop.resized(type, id, box, options);
    announce();
    if (options.viewType === "BAR") {
      return;
    }
    let last: { height: number; width: number } = box.getBoundingClientRect();
    const observer = new ResizeObserver((entries) => {
      const area = entries.at(-1)?.contentRect;
      const isSettled =
        !area ||
        (Math.abs(area.height - last.height) < 1 &&
          Math.abs(area.width - last.width) < 1);
      if (!isSettled) {
        last = area;
        placeBox(box, options, host.settings);
        announce();
      }
    });
    observer.observe(box);
    signal.addEventListener("abort", () => observer.disconnect(), {
      once: true,
    });
  }
  /** Links close the dialog, unless they open another tab. Buttons are counted. */
  #listen(engagement: Engagement, modal: Modal) {
    const { reporter } = this.#tools;
    const { content, signal } = modal;
    for (const link of content.querySelectorAll("a")) {
      link.addEventListener(
        "click",
        (event) => {
          if (reporter.desktop.isOn) {
            event.preventDefault();
            reporter.desktopLink(engagement, link);
          }
          if (link.target !== "_blank") {
            modal.close();
          }
        },
        { signal }
      );
    }
    for (const button of content.querySelectorAll("button")) {
      button.addEventListener("click", () => reporter.click(engagement), {
        signal,
      });
    }
  }
  #embed(engagement: Engagement, options: Fields, wrapper: HTMLElement) {
    const { finish, host } = this.#tools;
    const selector = textOf(options.embeddedSelector) ?? "";
    const [place, ...others] = findAll(selector, true);
    if (!(place instanceof HTMLElement) || others.length > 0) {
      return;
    }
    place.querySelector(":scope > .apt-dialog-content-wrapper")?.remove();
    place.append(wrapper);
    wrapper.classList.add(
      "px-engagement-wrapper",
      "px-engagement-wrapper-dialog"
    );
    addStyles(
      wrapper,
      engagement.content,
      host.settings,
      { own: selector, shared: selector },
      ""
    );
    setHeight(options, place, wrapper, this.#tools.reporter.desktop.isOn);
    place.style.width =
      options.viewType === "BAR" ? "100%" : pixels(options.width);
    place.style.position = "relative";
    wrapper.style.position = "relative";
    setBackground(options, wrapper);
    const remove = () => {
      wrapper.remove();
      place.removeAttribute("style");
    };
    const close = document.createElement("div");
    close.className = "apt-embedded-close";
    close.addEventListener("click", () => {
      remove();
      finish(type);
    });
    wrapper.append(close);
    host.run.signal.addEventListener("abort", remove, { once: true });
    this.#complete(engagement);
    announceLinks(wrapper, engagement, host.hub, host.signal);
  }
}
