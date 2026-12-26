import { fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Settings } from "./app.js";
import type { Account } from "./config.js";
import type { GorgiasOptions } from "./options.js";

type ConvertWindow = Window & { RevenueAddon?: Fields };
/** What Gorgias Convert's own page bundle published, if it runs. */
export const convertPage = () => {
  // SAFETY: The member is optional and its values are checked before use.
  const page = window as ConvertWindow;
  return fieldsOf(page.RevenueAddon);
};

/** Run once Gorgias Convert is on the page, now or after its bundle loaded. */
export const onConvert = (
  options: GorgiasOptions,
  signal: AbortSignal,
  run: () => void
) => {
  if (
    options.convert?.campaigns !== undefined ||
    convertPage().subscription !== undefined
  ) {
    run();
  } else {
    window.addEventListener("gorgias-convert-bundle-loaded", run, {
      once: true,
      signal,
    });
  }
};

export const isMobile = () =>
  /android|iphone|ipod|ipad|mobile/iu.test(navigator.userAgent);

/** The visitor can touch the screen, as far as the browser tells. */
export const hasTouch = () =>
  navigator.maxTouchPoints > 0 ||
  window.matchMedia("(pointer:coarse)").matches ||
  "orientation" in window ||
  isMobile();

const narrow = { landscape: 992, portrait: 767 };
/** The page has room for one column only. */
export const isNarrow = () =>
  window.innerWidth <=
  (window.innerHeight > window.innerWidth ? narrow.portrait : narrow.landscape);

/** Which paid parts of the service this visitor has. Experiments can change them. */
export const createFeatures = (
  account: Account,
  options: GorgiasOptions,
  settings: Settings
) => {
  const { agent, flag } = account;
  const { experiments } = settings;
  const assistant = () =>
    agent.enabled &&
    (!flag("linear.task_AIEXP_9079.ai_agent_experiment") ||
      experiments.get("ai-agent") !== false);
  const convert = () => {
    const { status } = fieldsOf(convertPage().subscription);
    return (
      status === "active" ||
      status === "trial" ||
      flag("revenue-beta-testers") ||
      options.convert?.campaigns !== undefined
    );
  };
  return {
    /** The automated assistant answers first. */
    assistant,
    /** On-site campaigns may run. */
    convert,
    /** The visitor lets the store measure what happens. */
    measures: () => true,
    /** Product suggestions and the attribution of orders. */
    sales() {
      if (
        flag("ai-shopping-assistant-ab-testing") &&
        experiments.has("shopping-assistant")
      ) {
        return experiments.get("shopping-assistant") === true;
      }
      if (flag("ai-shopping-assistant-enforce-deactivation")) {
        return false;
      }
      return (assistant() && agent.scopes.includes("sales")) || convert();
    },
    /** The visitor lets the store use these measurements for marketing too. */
    tracks: () => true,
    /** The visitor took back an earlier permission to measure. */
    withdrawn: () => false,
  };
};
export type Features = ReturnType<typeof createFeatures>;
