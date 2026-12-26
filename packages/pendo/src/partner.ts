import type { Value } from "@ownside/core/values";

import type { Config } from "./config.js";
import { encodeText } from "./squeeze.js";

const exampleAccount = "ACCOUNT-UNIQUE-ID";
/** Partners that put Pendo into the software of others share one key among accounts. */
export const isPartner = (config: Config) =>
  config.flag("trainingPartner") ||
  (config.flag("allowPartnerAnalyticsForwarding") &&
    config.flag("adoptAnalyticsForwarding"));
/** Partners name the account outside of the packed data as well. */
export const accountParameter = (account: Value, seller: Value) => {
  const name = seller || (account !== exampleAccount && account);
  return name ? { acc: encodeText(String(name)) } : undefined;
};
