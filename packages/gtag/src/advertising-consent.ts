import { isFields, isFlag } from "@ownside/core/values";

import type { Context } from "./context.js";
import type { Query } from "./encoding.js";
import { valueOf } from "./event.js";
import type { TagEvent } from "./event.js";

/** Consent and personalization as every Google endpoint reports them. */
export const consentFields = (
  { consent, environment, place, privacy }: Context,
  event: TagEvent
): Query => {
  const setting = valueOf(event, "allow_ad_personalization_signals");
  const personalization = isFlag(setting) ? setting : undefined;
  const personalized = consent.personalizes(personalization);
  return {
    ...consent.report(personalization, privacy.applies),
    _ng: place.region === "US-CO" ? "1" : undefined,
    npa: personalized ? "0" : "1",
    pscdl: consent.allowed("ad_storage") ? environment.label : "denied",
    tcfd: privacy.summary,
  };
};

/** The IDs from `set("developer_id.dAbC", true)`. */
export const developerIds = ({ config, shared }: TagEvent) => {
  const ids = [shared.developer_id, config.developer_id]
    .filter((entry) => isFields(entry))
    .flatMap((entry) => Object.keys(entry).filter((id) => entry[id] === true));
  return ids.length > 0 ? [...new Set(ids)].join(".") : undefined;
};
