import { quietly } from "@ownside/core/async";
import { readStorage } from "@ownside/core/storage";
import {
  fieldsOf,
  isFields,
  isPresent,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/** Settings of a site, as settings.luckyorange.com returns them. */
export type LuckyOrangeSettings = Fields;

const readPath = (source: Fields, path: string) => {
  let value: Value = source;
  for (const step of path.split(".")) {
    if (Array.isArray(value)) {
      value = value[Number(step)];
    } else if (isFields(value) && Object.hasOwn(value, step)) {
      value = value[step];
    } else {
      return;
    }
  }
  return value;
};

/** Read the settings and keep time by the clock of the server. */
export const createSettings = (
  siteId: string,
  state: LuckyOrangeSettings,
  fetched = Date.now()
) => {
  let localTime = fetched;
  let serverTime = new Date(
    numberOf(state.serverTime) ?? textOf(state.serverTime) ?? fetched
  ).getTime();
  const get = (path: string, fallback?: Value) =>
    readPath(state, path) ?? fallback;
  const now = () => serverTime + Date.now() - localTime;
  return {
    get,
    getCurrentServerTime: now,
    getSiteId: () => textOf(get("site.id")) ?? siteId,
    getTimeData: () => ({ localTime, serverTime }),
    has: (path: string) => Boolean(get(path)),
    list: (path: string) => listOf(get(path)).filter(isFields),
    record: (path: string) => fieldsOf(get(path)),
    state,
    updateServerTime(time: number) {
      if (time > 0) {
        localTime = Date.now();
        serverTime = time;
      }
    },
  };
};
export type Settings = ReturnType<typeof createSettings>;

export interface SettingsRequest {
  endpoint: string;
  signal: AbortSignal;
  siteId: string;
  visitorId: string | undefined;
}
/** Fetch the settings as data. A refusal gives undefined. */
export const loadSettings = async ({
  endpoint,
  signal,
  siteId,
  visitorId,
}: SettingsRequest) => {
  const url = new URL(`${endpoint}/${encodeURIComponent(siteId)}`);
  const unsampled = readStorage("localStorage", "lo-sampling-disabled");
  if (isPresent(unsampled) && unsampled !== "false") {
    url.searchParams.set("sampling", "false");
  }
  const response = await quietly(
    fetch(url, {
      headers: {
        "x-lucky-referrer": document.referrer,
        "x-lucky-uid": visitorId ?? "",
      },
      signal,
    })
  );
  if (!response?.ok) {
    return;
  }
  const settings: Value = await quietly(response.json());
  return isFields(settings) ? settings : undefined;
};
