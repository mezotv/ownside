import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isNumber, isPresent, textOf } from "@ownside/core/values";

import { BadgeTooltip } from "./badge-tooltip.js";
import { withOpacity } from "./colors.js";
import { contentOf } from "./content-markup.js";
import { placeByElement } from "./element-placement.js";
import { usesDarkTheme } from "./guide-popup-style.js";
import { anchorOf, placePopper } from "./popper.js";
import { findAnywhere, ruleOf } from "./selectors.js";
import type { Settings } from "./settings.js";
import { standInOf } from "./stand-in.js";
import { firstTab, keepFocusOn, onEnter } from "./tabbing.js";
import { isShown } from "./visibility.js";

const usualLayer = "99998";
const layerOf = (value: Value) =>
  isPresent(value) && value !== "" && !Number.isNaN(Number(value))
    ? String(value)
    : usualLayer;
const triggers = new Map(
  Object.entries({ ON_CLICK: "click", ON_HOVER: "mouseover" })
);

export type LoadIcon = (
  name: string,
  onLoaded: (icon: Element) => void
) => void;
export interface BadgeTools {
  loadIcon: LoadIcon;
  /** Runs when people ask for the engagement of the badge. */
  onOpen: (badge: Badge) => void;
  settings: Settings;
}

/** A small round button beside an element, which opens an engagement. */
export class Badge {
  readonly #fields: Fields;
  readonly #item: Fields;
  readonly #tools: BadgeTools;
  #box: HTMLElement | undefined;
  #controller = new AbortController();
  #frame = 0;
  #isVisible = true;
  #target: Element | null = null;
  #tooltip: BadgeTooltip | undefined;
  constructor(item: Fields, tools: BadgeTools) {
    this.#item = item;
    this.#fields = fieldsOf(item.badgeSettings);
    this.#tools = tools;
  }
  /** The ID of the element on the page. */
  get elementId() {
    return `apt-${String(this.#fields.id)}`;
  }
  get id() {
    return this.#fields.id;
  }
  get item() {
    return this.#item;
  }
  get isDrawn() {
    return this.#box !== undefined;
  }
  /** Whether the badge goes away after people opened its engagement. */
  get isSingle() {
    const { engagementTrigger, qualificationScopeType } = this.#fields;
    return (
      qualificationScopeType === "ONCE" && engagementTrigger === "ON_CLICK"
    );
  }
  #find() {
    const { settings } = this.#tools;
    const rule = ruleOf(this.#fields.elementSelector);
    const known = this.#target;
    const isKept =
      known?.isConnected &&
      !standInOf(known) &&
      (!rule?.selector || known.matches(rule.selector));
    if (!isKept) {
      this.#target = rule ? findAnywhere(rule, settings) : null;
    }
    return this.#target;
  }
  /** Put the badge on the page. Without its element, there is nothing to draw. */
  draw() {
    if (!this.#find()) {
      return false;
    }
    this.destroy();
    this.#controller = new AbortController();
    const box = document.createElement("div");
    this.#box = box;
    this.#isVisible = true;
    box.className = "apt-badge";
    box.id = this.elementId;
    box.style.visibility = "hidden";
    this.#paint(box);
    this.#listen(box);
    this.#tools.settings.root.append(box);
    this.#explain(box);
    box.tabIndex = firstTab - 1;
    this.#place();
    this.#schedule();
    const { signal } = this.#controller;
    const follow = () => this.#schedule();
    window.addEventListener("resize", follow, { passive: true, signal });
    window.addEventListener("scroll", follow, {
      capture: true,
      passive: true,
      signal,
    });
    return true;
  }
  #paint(box: HTMLElement) {
    const fields = this.#fields;
    const { style } = box;
    const size = `${String(fieldsOf(fields.badgeHotspotSettings).spotSize)}px`;
    style.zIndex = layerOf(fields.customZIndex);
    style.height = size;
    style.width = size;
    style.borderColor = textOf(fields.borderColor) ?? "";
    style.borderWidth = `${String(fields.borderWidth)}px`;
    style.borderRadius = "50%";
    const address = textOf(fields.imageUrl);
    if (fields.useImage && address) {
      this.#paintImage(box, address);
      return;
    }
    const icon = textOf(fields.badgeIcon);
    if (!icon) {
      return;
    }
    const { backgroundFill: fill } = fields;
    style.backgroundColor = withOpacity(
      fields.backgroundColor,
      isNumber(fill) ? fill / 100 : 1
    );
    this.#tools.loadIcon(icon, (drawing) => this.#showIcon(box, drawing));
  }
  #paintImage(box: HTMLElement, address: string) {
    const { style } = box;
    const image = document.createElement("img");
    image.src = address;
    style.backgroundColor = "transparent";
    if (fieldsOf(this.#fields.altSettings).preserveImageShape) {
      style.height = "auto";
      style.borderRadius = "0px";
      box.classList.add("apt-badge--preserve");
    }
    box.replaceChildren(image);
  }
  #showIcon(box: HTMLElement, icon: Element) {
    if (icon instanceof SVGElement) {
      const { style } = icon;
      style.height = "100%";
      style.width = "100%";
      style.padding = "7%";
      style.stroke = textOf(this.#fields.badgeIconColor) ?? "";
      style.boxSizing = "border-box";
    }
    box.replaceChildren(icon);
  }
  #listen(box: HTMLElement) {
    const { engagementTrigger, standalone } = this.#fields;
    const { signal } = this.#controller;
    const type = triggers.get(textOf(engagementTrigger) ?? "");
    keepFocusOn(box, signal);
    if (!type) {
      return;
    }
    if (standalone) {
      const toggle = () =>
        this.#tooltip?.isOpen ? this.#tooltip.hide() : this.#tooltip?.show();
      onEnter(box, toggle, signal);
      return;
    }
    const open = () => {
      const isBusy =
        document.querySelector(".apt-hotspot-element, .apt-guide-popup") !==
        null;
      if (!isBusy) {
        this.#tools.onOpen(this);
      }
    };
    onEnter(box, open, signal);
    box.addEventListener(type, open, { signal });
  }
  /** Name the badge for screen readers, and add its tooltip. */
  #explain(box: HTMLElement) {
    const fields = this.#fields;
    const { settings } = this.#tools;
    const { alternateText, engagementTrigger, standalone } = fields;
    const look = fieldsOf(fields.altSettings);
    const words = look.enabled
      ? contentOf(textOf(look.text) ?? "", settings).textContent
      : "Badge";
    box.setAttribute("aria-label", textOf(alternateText) || (words ?? ""));
    const isClick = engagementTrigger === "ON_CLICK";
    if (look.enabled && (standalone || isClick)) {
      this.#tooltip = new BadgeTooltip({
        badge: box,
        isDark: usesDarkTheme(this.#item.contentTheme),
        layer: layerOf(fields.customZIndex),
        look,
        opensOnClick: Boolean(standalone) && isClick,
        settings,
        styles: fields,
      });
    }
  }
  #place() {
    const { settings } = this.#tools;
    if (this.#box && this.#target) {
      const position = fieldsOf(this.#fields.positionSettings);
      placePopper(
        this.#box,
        this.#target,
        {
          ...anchorOf(position, false),
          isFixed: settings.is("badgesUseFixedPosition"),
        },
        settings
      );
      if (standInOf(this.#target)) {
        this.#placeInFrame(this.#box, this.#target, position);
      }
    }
  }
  /** Beside elements in frames, PX places badges in the way of a guide. */
  #placeInFrame(box: HTMLElement, target: Element, position: Fields) {
    const vertical = String(position.positionVertical).toLowerCase();
    box.style.removeProperty("will-change");
    placeByElement(
      box,
      target,
      {
        horizontal: String(position.positionHorizontal).toLowerCase(),
        vertical: vertical === "middle" ? "center" : vertical,
      },
      {
        isForced: true,
        isTransformed: true,
        shift: {
          left: Number(position.positionLeftDelta) || 0,
          top: Number(position.positionTopDelta) || 0,
        },
      },
      this.#tools.settings
    );
  }
  #schedule() {
    if (this.#frame === 0) {
      this.#frame = window.requestAnimationFrame(() => {
        this.#frame = 0;
        this.#update();
      });
    }
  }
  #update() {
    this.#place();
    this.#box?.style.removeProperty("visibility");
    const target = this.#find();
    if (!target) {
      this.destroy();
      return;
    }
    const isVisible = isShown(target, true, true);
    this.#box?.classList.toggle("apt-badge--hidden", !isVisible);
    if (!isVisible) {
      this.#tooltip?.hide(0);
    } else if (!this.#isVisible) {
      this.#schedule();
    }
    this.#isVisible = isVisible;
  }
  /** Follow the element after the page changed. */
  follow() {
    this.#find();
    this.#schedule();
  }
  destroy() {
    window.cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#controller.abort();
    this.#tooltip?.destroy();
    this.#tooltip = undefined;
    this.#box?.remove();
    this.#box = undefined;
  }
}
