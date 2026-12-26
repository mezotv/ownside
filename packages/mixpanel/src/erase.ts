import { forgetChoice } from "./consent.js";
import { forgetBatches } from "./delivery.js";
import { purgeFlags } from "./flag-store.js";
import type { MixpanelOptions } from "./mixpanel.js";
import { defaults } from "./options.js";
import { Persistence } from "./persistence.js";
import { forgetRecordings } from "./recorder.js";
import { forgetTab, readTab, tabNameOf } from "./tab-id.js";

/** Delete what earlier pages stored for an instance that does not run on this one. */
export const eraseInstance = async (
  token: string,
  options: MixpanelOptions = {},
  name = "mixpanel"
) => {
  const config = { ...defaults(), ...options, name, token };
  config.persistence_name ||= config.cookie_name;
  new Persistence(config, new AbortController().signal).forget();
  forgetChoice(config);
  forgetBatches(token);
  const tabName = tabNameOf(config);
  const tab = readTab(tabName);
  forgetTab(tabName);
  await Promise.all([purgeFlags(token), forgetRecordings(token, tab)]);
};
