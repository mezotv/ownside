import { later } from "@ownside/core/client";
import { listOf, textOf } from "@ownside/core/values";

import type { EngagementTools, Presenter } from "./engagement-tools.js";
import type { Engagement } from "./engagement.js";
import { isPositive } from "./engagement.js";
import type { GuideOverlay } from "./guide-overlay.js";
import { GuidePlayer } from "./guide-player.js";
import { coversPage, isAutomatic } from "./guide-steps.js";
import { styleElement } from "./scoped-css.js";
import type { Settings } from "./settings.js";

const second = 1000;
const fontLimit = 3000;
/** Add the fonts of the account, and wait a little until they are there. */
const loadFonts = async (
  { content }: Engagement,
  settings: Settings,
  signal: AbortSignal
) => {
  const rules = listOf(content.fontCssRules).map((rule) => textOf(rule) ?? "");
  if (rules.length > 0) {
    const style = styleElement(rules.join("\n"), settings);
    document.head.append(style);
    signal.addEventListener("abort", () => style.remove(), { once: true });
  }
  const { promise, resolve } = Promise.withResolvers<undefined>();
  const timer = setTimeout(resolve, fontLimit);
  await Promise.race([document.fonts?.ready, promise]);
  clearTimeout(timer);
};

/** Shows guides, one at a time. */
export class Guide implements Presenter {
  #cancel: (() => void) | undefined;
  #engagement: Engagement | undefined;
  #player: GuidePlayer | undefined;
  #run = new AbortController();
  readonly #overlay: GuideOverlay;
  readonly #tools: EngagementTools;
  constructor(tools: EngagementTools, overlay: GuideOverlay) {
    this.#tools = tools;
    this.#overlay = overlay;
  }
  show(engagement: Engagement) {
    const { delay, timeout } = engagement.content;
    if (!isAutomatic(engagement)) {
      this.#start(engagement);
      return;
    }
    const { signal } = this.#tools.host.run;
    const start = () => {
      this.#start(engagement);
      if (isPositive(timeout)) {
        this.#cancel = later(signal, Number(timeout) * second, () =>
          this.close()
        );
      }
    };
    if (isPositive(delay)) {
      this.#cancel = later(signal, Number(delay) * second, start);
    } else {
      start();
    }
  }
  #start(engagement: Engagement) {
    this.#player?.dismiss();
    this.#run = new AbortController();
    const { signal } = this.#run;
    const { signal: run } = this.#tools.host.run;
    this.#engagement = engagement;
    const player = new GuidePlayer(engagement, this.#overlay, this.#tools);
    this.#player = player;
    const advance = player.start();
    const work = async () => {
      await loadFonts(engagement, this.#tools.host.settings, signal);
      if (!signal.aborted && !run.aborted) {
        advance();
      }
    };
    void work();
  }
  close() {
    this.#cancel?.();
    this.#run.abort();
    if (this.#player) {
      this.#player.dismiss();
      this.#player = undefined;
    } else {
      this.#tools.finish("IN_APP_GUIDE");
    }
    this.#engagement = undefined;
  }
  /** The layer of the current step. */
  get layer() {
    return this.#player?.step?.fields.zIndex;
  }
  get isCovering() {
    const step = this.#player?.step;
    return Boolean(
      this.#engagement && step && coversPage(this.#engagement, step)
    );
  }
}
