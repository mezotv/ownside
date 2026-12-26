import { isText, listOf, parseValue } from "@ownside/core/values";

import type { Provider } from "./providers.js";
import { cameFromOutside } from "./referrer.js";
import type { CampaignId } from "./session.js";
import { secondsInDay } from "./site.js";

const visitsName = "wisepops_visits";
const longest = 10;

/** The times of the last visits, newest first. */
export const createVisits = (initial: Provider) => {
  let provider = initial;
  let times = listOf(parseValue(provider.get(visitsName))).filter(isText);
  const save = () => provider.set(visitsName, JSON.stringify(times), false);
  return {
    add(time: Date) {
      if (cameFromOutside() || !times.length) {
        times = [time.toJSON(), ...times].slice(0, longest);
        save();
      }
    },
    save,
    times: (): readonly string[] => times,
    use(next: Provider) {
      provider.remove(visitsName);
      provider = next;
      save();
    },
  };
};
export type Visits = ReturnType<typeof createVisits>;

const pauseName = "wisepops_noshow";
const pauseLength = 30 * secondsInDay * 1000;
const timeIn = (text: string | undefined) => {
  if (!text) {
    return null;
  }
  const parsed = new Date(text);
  const time = Number.isNaN(parsed.getTime())
    ? Math.trunc(Number(text))
    : parsed.getTime();
  return time >= Date.now() ? time : null;
};

/** Campaigns that must not appear, one by one or all for 30 days. */
export const createPause = (initial: Provider) => {
  let provider = initial;
  const parts = (provider.get(pauseName) ?? "")
    .split("|")
    .map((part) => part.split(":"));
  const list = parts.find(([kind]) => kind === "c")?.[1];
  const [, ...stamp] = parts.find(([kind]) => kind === "t") ?? [];
  // Earlier versions stored only the time.
  const legacy = parts.find(
    ([kind]) => kind !== "" && Number.isFinite(Number(kind))
  );
  let campaigns = list ? list.split(",") : [];
  let until = timeIn(stamp.join(":") || legacy?.[0]);
  const save = () => {
    const value = [
      ...(until === null ? [] : [`t:${until}`]),
      ...(campaigns.length ? [`c:${campaigns.join(",")}`] : []),
    ].join("|");
    if (value) {
      provider.set(pauseName, value, false);
    } else {
      provider.remove(pauseName);
    }
  };
  if (until === null && (stamp.length || legacy)) {
    save();
  }
  return {
    campaigns: () => campaigns.join(","),
    has: (id?: CampaignId) =>
      id ? campaigns.includes(String(id)) : until !== null,
    save,
    /** Pause everything, end that pause, or stop one campaign for good. */
    set(target: CampaignId | boolean = true) {
      if (target === true) {
        until = Date.now() + pauseLength;
      } else if (target === false) {
        until = null;
      } else {
        campaigns = [...campaigns, String(target)];
      }
      save();
    },
    until: () => until,
    use(next: Provider) {
      provider.remove(pauseName);
      provider = next;
      save();
    },
  };
};
export type Pause = ReturnType<typeof createPause>;
