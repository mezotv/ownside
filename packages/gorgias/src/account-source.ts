import { replyText } from "@ownside/core/request";
import type { Fields } from "@ownside/core/values";
import { textOf } from "@ownside/core/values";

import type { Settings } from "./app.js";
import { extractConfiguration, isConfiguration, services } from "./config.js";
import type { Account } from "./config.js";
import { longestReply } from "./http.js";
import type { GorgiasOptions } from "./options.js";

const defaultHeight = 90;

interface Source {
  /** Address of the published script that carried the configuration. */
  bundleUrl?: string;
  configuration: Fields;
}

/** Take the given account settings, or read them from the published bundle as data. */
export const loadConfiguration = async (
  { appKey, config }: GorgiasOptions,
  signal: AbortSignal
): Promise<Source | undefined> => {
  if (config) {
    return isConfiguration(config) ? { configuration: config } : undefined;
  }
  if (!appKey) {
    return undefined;
  }
  const url = new URL("/gorgias-chat-bundle.js", services.config);
  url.searchParams.set("appKey", appKey);
  try {
    const reply = await fetch(url, { signal });
    const found = reply.ok
      ? extractConfiguration(
          (await replyText(reply, longestReply, signal)) ?? ""
        )
      : undefined;
    return isConfiguration(found)
      ? { bundleUrl: url.href, configuration: found }
      : undefined;
  } catch {
    return undefined;
  }
};

/** The switches of a chat before the page changes any of them. */
export const createSettings = (
  { agent, decoration, preferences }: Account,
  options: GorgiasOptions
): Settings => ({
  attachments: true,
  cartButton: true,
  chatHeight: defaultHeight,
  experiments: new Map(),
  hidden: false,
  hideOnMobile: preferences.hideOnMobile,
  hideOutsideHours: options.hideOutsideHours ?? preferences.hideOutsideHours,
  position: decoration.position,
  privacyRequired: false,
  self: true,
  shopDomain: textOf(options.shopifyDomain),
  startButton: true,
  starters: agent.starters,
  tracking: true,
});
