import { fieldsOf, numberOf } from "@ownside/core/values";

import { readPause, secondsOf } from "./campaign-model.js";
import type { Campaign } from "./campaign-model.js";
import { now } from "./convert-database.js";
import type { ConvertDatabase, Display } from "./convert-database.js";
import { convertPage } from "./features.js";

const day = 24 * 60 * 60;
const usualPause = { unit: "seconds", value: 30 };

/** What the account allows between and across all campaigns. */
const readLimits = () => {
  const { campaign_frequency: source } = fieldsOf(convertPage().settings);
  const frequency = fieldsOf(source);
  const { min_time_between_campaigns: pause } = frequency;
  return {
    most: numberOf(fieldsOf(frequency.max_campaign_in_session).value),
    pause: pause === null ? undefined : (readPause(pause) ?? usualPause),
  };
};
/** With a pause, a campaign may follow another that is still on the page. */
export const allowsSeveral = () => readLimits().pause !== undefined;

const isTooSoon = (displays: readonly Display[], wait?: number) =>
  Boolean(wait) && displays.some(({ time }) => now() - time < (wait ?? 0));

/** Remember when campaigns were shown, and how often each may show again. */
export const createLimits = (database: ConvertDatabase) => ({
  async allows({ id, most, pause }: Campaign) {
    const all = await database.displays();
    const own = all.filter((item) => item.id === id);
    const today = own.filter(({ time }) => time >= now() - day);
    const limits = readLimits();
    // The limit across campaigns counts every stored display, as in the original.
    return !(
      (most && today.length >= most) ||
      (limits.most && all.length >= limits.most) ||
      isTooSoon(own, pause && secondsOf(pause)) ||
      isTooSoon(all, limits.pause && secondsOf(limits.pause))
    );
  },
  note: (id: string) => database.addDisplay(id),
});
