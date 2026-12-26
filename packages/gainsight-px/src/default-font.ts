import type { Fields } from "@ownside/core/values";
import { listOf, textOf } from "@ownside/core/values";

import { putStyle, styleElement } from "./scoped-css.js";
import type { Settings } from "./settings.js";

const styleId = "px-default-font-var";
const areas = [
  ".apt-step-content",
  ".px-close-button",
  ".apt-badge-tippy",
  ".apt-hotspot-dynamic",
  ".apt-badge",
  ".apt-vex",
].join(", ");

/** The font of the account for text without a font of its own. */
export class DefaultFont {
  readonly #settings: Settings;
  #sheets: HTMLStyleElement[] = [];
  constructor(settings: Settings, signal: AbortSignal) {
    this.#settings = settings;
    signal.addEventListener("abort", () => this.#remove(), { once: true });
  }
  #remove() {
    for (const sheet of this.#sheets) {
      sheet.remove();
    }
    this.#sheets = [];
  }
  load({ defaultFont, defaultFontCssRules }: Fields) {
    if (!defaultFont) {
      return;
    }
    this.#remove();
    const name = String(defaultFont).replaceAll(/[^A-Za-z0-9 _-]/gu, "");
    this.#sheets.push(
      putStyle(
        `${areas} { --px-default-font: "${name}"; }`,
        styleId,
        this.#settings
      )
    );
    const rules = listOf(defaultFontCssRules).map((rule) => textOf(rule) ?? "");
    if (rules.length > 0) {
      const sheet = styleElement(rules.join("\n"), this.#settings);
      document.head.append(sheet);
      this.#sheets.push(sheet);
    }
  }
}
