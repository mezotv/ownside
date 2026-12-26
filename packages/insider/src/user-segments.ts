import { fieldsOf, isText } from "@ownside/core/values";

import type { CampaignRules } from "./campaign-rules.js";
import type { Variation } from "./campaign-settings.js";
import { SHOWN } from "./campaigns.js";
import type { Campaigns } from "./campaigns.js";
import { HOUR, inFuture } from "./clock.js";
import { NAMES } from "./names.js";
import type { Site } from "./site.js";

const draw = (variations: Variation[]) => {
  const [random = 0] = crypto.getRandomValues(new Uint32Array(1));
  const ticket = (random % 100) + 1;
  let limit = 0;
  return variations.find(({ ratio }) => {
    limit += Number(ratio);
    return ticket <= limit;
  })?.vi;
};
/** Choose one variation of each campaign builder for the visitor. */
export const createUserSegments = (
  { settings, store }: Site,
  campaigns: Campaigns,
  rules: CampaignRules
) => {
  const builders = settings.campaignBuilders;
  const chosen = new Map<string, string>();

  /** A visitor who saw a variation keeps it. */
  const lastShown = (variations: Variation[]) => {
    const seen = variations
      .filter(
        ({ ratio, vi }) => Number(ratio) > 0 && campaigns.status(vi)[SHOWN]
      )
      .map(({ vi }) => ({ id: vi, time: Number(campaigns.storage(vi)?.viDa) }));
    let latest = seen.at(0);
    for (const entry of seen) {
      if (latest && (entry.time || 0) > (latest.time || 0)) {
        latest = entry;
      }
    }
    return latest?.id;
  };
  const choose = (builder: string) => {
    const variations = campaigns.variations(builder);
    const id = lastShown(variations) ?? draw(variations);
    if (id !== undefined) {
      chosen.set(builder, id);
    }
  };
  return {
    /** The variation that the visitor sees of a builder. */
    active: (builder: number | string) => chosen.get(String(builder)),
    /** Whether the visitor belongs to a variation. */
    includes: (id: string) =>
      [...chosen].some(
        ([builder, variation]) =>
          String(variation) === String(id) && builders[builder] !== undefined
      ),
    store() {
      chosen.clear();
      for (const [builder, id] of Object.entries(
        fieldsOf(store.get(NAMES.segments))
      )) {
        if (id) {
          chosen.set(builder, isText(id) ? id : String(id));
        }
      }
      for (const [builder, { s: rule }] of Object.entries(builders)) {
        const takesPart =
          rule === null || (rule !== undefined && rules.test(rule));
        if (!chosen.has(builder) && takesPart) {
          choose(builder);
        }
      }
      store.set(NAMES.segments, Object.fromEntries(chosen), {
        allowNumbers: true,
        expires: inFuture(HOUR),
      });
    },
  };
};
export type UserSegments = ReturnType<typeof createUserSegments>;
