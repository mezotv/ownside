import { later } from "@ownside/core/client";
import { fieldsOf } from "@ownside/core/values";

import type { Runtime } from "./runtime.js";
import type { Campaign } from "./site.js";
import { createStyle } from "./styles.js";

const longestMask = 5000;
const usesPreview = ({ ruleDisjs }: Campaign["rules"][number]) =>
  (ruleDisjs ?? []).some((group) => fieldsOf(group).condType === "_Preview");

/** Hide what a campaign will replace, so that visitors do not see it change. */
export const createMasking = (runtime: Runtime) => {
  const { nonce, signal, state } = runtime;
  const { timeout } = fieldsOf(state.antiFlicker);
  const hidden = new Set<string>();
  let style: HTMLStyleElement | undefined;
  let isStale = false;
  let written = "";
  const write = () => {
    isStale = false;
    if (signal.aborted) {
      return;
    }
    const css = [...hidden]
      .map((selector) => `${selector}:not([dy-masking="never"])`)
      .join(",");
    const text = css ? `${css}{opacity:0;visibility:hidden;}` : "";
    if (!style) {
      style = createStyle(text, nonce);
      style.id = "dy-css-masking";
      document.head.append(style);
      signal.addEventListener("abort", () => style?.remove());
    } else if (text !== written) {
      style.textContent = text;
    }
    written = text;
  };
  /** Hide at once, and show again together with everything that is ready. */
  const update = (isUrgent: boolean) => {
    if (isUrgent) {
      queueMicrotask(write);
    } else if (!isStale) {
      isStale = true;
      later(signal, 0, write);
    }
  };
  const selectorOf = ({ embedOptions, rules }: Campaign) =>
    runtime.enabled("ANTI_FLICKERING") &&
    embedOptions?.replaceOption === "replace" &&
    !(rules.length && rules.every(usesPreview))
      ? embedOptions.selector
      : undefined;
  const forget = (campaign: Campaign) => {
    const selector = selectorOf(campaign);
    if (selector && hidden.delete(selector)) {
      update(false);
    }
  };
  return {
    forget,
    protect(campaign: Campaign) {
      const selector = selectorOf(campaign);
      if (selector && !hidden.has(selector)) {
        hidden.add(selector);
        update(true);
        later(
          signal,
          timeout === undefined ? longestMask : Number(timeout),
          () => forget(campaign)
        );
      }
    },
  };
};
export type Masking = ReturnType<typeof createMasking>;
