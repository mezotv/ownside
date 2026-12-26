import type { CampaignSettings } from "../campaign-settings.js";
import { HOUR, inFuture, MINUTE } from "../clock.js";
import { debug } from "../debug.js";
import { NAMES } from "../names.js";
import type { Site } from "../site.js";
import { isOnPage, locationOf } from "./placement.js";

/** A test between two versions of a page does not count. */
const unlimited = new Set(["web-versus", "mobile-versus"]);

export const showsAlways = (campaign: CampaignSettings) =>
  Boolean(locationOf(campaign).showAlways || campaign.hps);

/** Limit how many campaigns may cover the page during some hours. */
export const createPageLimit = ({ flow, settings, store }: Site) => {
  const { maxCount, timeSpan } = settings.partner.shownCampLimit;
  const shown = () => {
    const ids = store.get(NAMES.pageLimit);
    return Array.isArray(ids) ? ids : undefined;
  };
  return {
    add(campaign: CampaignSettings) {
      const { id } = campaign;
      if (!isOnPage(campaign) || shown()?.includes(id)) {
        return;
      }
      // Insider replaces the list, so it never holds more than one campaign.
      store.set(NAMES.pageLimit, [id], {
        expires: inFuture(flow.essentialOnly ? 30 * MINUTE : timeSpan * HOUR),
      });
    },
    isReached(campaign: CampaignSettings) {
      const ids = shown();
      const isUnlimited =
        !campaign.idet && (unlimited.has(campaign.pa) || showsAlways(campaign));
      if (isUnlimited || !ids || !isOnPage(campaign)) {
        return false;
      }
      const isReached = ids.length >= maxCount;
      if (isReached) {
        debug(
          "You can't see any on page campaigns from now on because of limit threshold."
        );
      }
      return isReached;
    },
  };
};
