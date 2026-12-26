import { readStorage, writeStorage } from "@ownside/core/storage";
import { parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

/** Entries that stay in the browser. */
export const saved = {
  debugAddress: "apc_debug_url",
  debugging: "apc_debug_enabled",
  group: "apc_group_id",
  localId: "apc_local_id",
  nextCampaign: "apc_next_campaign_id",
  nextContent: "apc_next_content_id",
  nextTactic: "apc_next_tactic_id",
  session: "apc_session",
  sessionStart: "apc_session_start_pending",
  targetErrors: "apc_ann_errors",
  user: "apc_user_id",
} as const;

/** Entries that end with the tab. */
export const tab = {
  checklist: "apc_curr_checklist",
  checklistSeen: "apc_cl:",
  dismissed: "_experience_dismissed_",
  experience: "apc_curr_experience",
  flow: "apc_curr_flow",
  stepAddresses: "apc_step_urls:",
  testing: "apc_followed_test_link",
  user: "apc_user",
} as const;

export const readSaved = (key: string) => readStorage("localStorage", key);
/** The clients that may store something now. */
const writers = new Set<AbortSignal>();
/** Let a client store entries until its signal aborts. */
export const allowWrites = (signal: AbortSignal) => {
  writers.add(signal);
  signal.addEventListener("abort", () => writers.delete(signal), {
    once: true,
  });
};
const isRefused = (value: string | null) =>
  value !== null && writers.size === 0;

export const writeSaved = (key: string, value: string | null) =>
  !isRefused(value) && writeStorage("localStorage", key, value);
export const readTab = (key: string) => readStorage("sessionStorage", key);
export const writeTab = (key: string, value: string | null) =>
  !isRefused(value) && writeStorage("sessionStorage", key, value);

export const readTabFields = (key: string) => parseFields(readTab(key));
export const writeTabFields = (key: string, value: Fields) =>
  writeTab(key, JSON.stringify(value));

const clear = (area: "localStorage" | "sessionStorage", prefix: string) => {
  try {
    for (const key of Object.keys(globalThis[area])) {
      if (key.startsWith(prefix)) {
        globalThis[area].removeItem(key);
      }
    }
  } catch {
    // Storage is unavailable, so there is nothing to remove.
  }
};
/** Remove every entry of the tab that starts with a prefix. */
export const clearTab = (prefix: string) => clear("sessionStorage", prefix);
/** Remove everything that Appcues keeps, also from earlier visits. */
export const clearAll = () => {
  for (const key of Object.values(saved)) {
    writeSaved(key, null);
  }
  for (const key of Object.values(tab)) {
    writeTab(key, null);
  }
  clear("localStorage", "apc_");
  clearTab("apc_");
  clearTab(tab.dismissed);
};

const minute = 60_000;
/** Keep an entry for one minute, for the page that opens next. */
export const writeBriefly = (key: string, value: string | null) => {
  writeSaved(key, String(value));
  writeSaved(`${key}_timeout`, String(Date.now() + minute));
};
export const forgetBrief = (key: string) => {
  writeSaved(key, null);
  writeSaved(`${key}_timeout`, null);
};
export const readBriefly = (key: string) => {
  const value = readSaved(key);
  if (value && Date.now() <= Number(readSaved(`${key}_timeout`))) {
    return value;
  }
  forgetBrief(key);
};
