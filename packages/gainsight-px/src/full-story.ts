import type { Fields } from "@ownside/core/values";

import type { Settings } from "./settings.js";

interface FullStory {
  getCurrentSessionURL?: (isNow: boolean) => string | null;
}
/** The address of the FullStory recording under way, when the account wants it. */
export const fullStoryFacts = (settings: Settings): Fields => {
  if (!settings.is("enableFullStory")) {
    return {};
  }
  try {
    const page: object = window;
    // SAFETY: FullStory names its own global, and a wrong one is caught below.
    const members = page as Readonly<Record<string, FullStory | undefined>>;
    const name = String(members._fs_namespace ?? "");
    const address = members[name]?.getCurrentSessionURL?.(true);
    return address ? { fs: address } : {};
  } catch {
    return {};
  }
};
