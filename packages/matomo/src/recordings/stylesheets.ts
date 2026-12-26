import { later } from "@ownside/core/client";

import { kinds } from "./events.js";
import type { Recorder } from "./events.js";

const mostRetries = 3;
const retryDelay = 300;

/** Give relative addresses their full form, because the player shows another page. */
const resolveUrls = (css: string, base: string) =>
  css.replaceAll(
    /url\((?!['"]?(?:data|http|https):)['"]?(?<path>[^'")]*)['"]?\)/giu,
    (whole: string, path: string) => {
      const url = URL.parse(path, base);
      return url ? whole.replace(path, () => url.href) : whole;
    }
  );

/** Text of the rules, or nothing if the browser protects the stylesheet. */
const readRules = ({ cssRules }: CSSStyleSheet) =>
  Array.from(cssRules, ({ cssText }) => `${cssText} `).join("");

/** Records the content of linked stylesheets, which can change after a visit. */
export class Stylesheets {
  readonly #record: Recorder;
  readonly #signal: AbortSignal;

  constructor(signal: AbortSignal, record: Recorder) {
    this.#signal = signal;
    this.#record = record;
  }

  #found(href: string, css: string) {
    if (css) {
      this.#record("both", [
        ["ti", 0],
        ["ty", kinds.css],
        ["s", href],
        ["te", resolveUrls(css, href)],
      ]);
    }
  }

  async #request(href: string) {
    try {
      const response = await fetch(href, { signal: this.#signal });
      if (response.ok) {
        this.#found(href, await response.text());
      }
    } catch {
      // The other server does not share the stylesheet. The player loads it instead.
    }
  }

  readonly #read = (href: string) => {
    const sheet = [...document.styleSheets].find(
      (entry) => entry.href === href
    );
    if (!sheet) {
      return false;
    }
    try {
      this.#found(href, readRules(sheet));
    } catch {
      this.#request(href);
    }
    return true;
  };

  /** Record a stylesheet now, or wait until the browser has loaded it. */
  record(href: string, retries = mostRetries) {
    if (!this.#read(href) && retries > 0) {
      later(this.#signal, retryDelay, () => this.record(href, retries - 1));
    }
  }
}
