import { cookieEntries } from "@ownside/core/cookies";

import type { EventContext } from "./context.js";
import { everyEvent } from "./plugin.js";
import type { Plugin } from "./plugin.js";
import { readCampaign } from "./query.js";
import { cookieStore } from "./stores.js";
import { fieldsOf, isFields, isText } from "./values.js";
import type { Fields, Value } from "./values.js";

interface HintNavigator extends Navigator {
  userAgentData?: {
    getHighEntropyValues: (names: string[]) => Promise<Fields>;
    toJSON: () => Fields;
  };
}

/** Read client hints. Detailed values need the names of the wanted hints. */
export const readAgentData = async (names?: string[]) => {
  const { userAgentData }: HintNavigator = navigator;
  if (!userAgentData || !names) {
    return userAgentData?.toJSON();
  }
  try {
    return await userAgentData.getHighEntropyValues(names);
  } catch {
    return userAgentData.toJSON();
  }
};

const networks = new Map([
  ["btid", "dataxu"],
  ["urid", "millennial-media"],
]);
/** The advertisement that brought the visitor, if one of two networks served it. */
export const adReferrer = (search: string): Fields | undefined => {
  for (const pair of search
    .replace(/^\?/u, "")
    .replaceAll("?", "&")
    .split("&")) {
    const [name = "", id] = pair.split("=");
    const type = networks.get(name);
    if (type) {
      return { id, type };
    }
  }
};

const searchText = (search: Value) => {
  if (!isFields(search)) {
    return isText(search) ? search : "";
  }
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(search)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      params.append(name, String(item));
    }
  }
  return params.toString();
};

/** The identifier that an AMP page shares through a cookie. */
export const ampId = () => {
  const [, id] = cookieEntries().find(([name]) => name === "_ga") ?? [];
  return id?.startsWith("amp") ? id : undefined;
};

export interface EnrichmentOptions {
  /** Read the campaign in another way than Analytics.js does. */
  campaign?: (search: string) => Fields;
  clientHints?: string[] | undefined;
  library: { name: string; version: string };
  /** Change the client hints before events carry them. */
  mapAgentData?: (data: Fields) => Fields;
  /** Remember the advertisement in a cookie. */
  persist: boolean;
  /** Ends access to that cookie. */
  signal?: AbortSignal;
}

/** The cookie that remembers the advertisement. */
export const referrerKey = "s:context.referrer";

/** Describe the browser, the campaign and the advertisement in the event context. */
export const browserEnrichment = ({
  campaign = readCampaign,
  clientHints,
  library,
  mapAgentData = (data) => data,
  persist,
  signal,
}: EnrichmentOptions): Plugin => {
  let userAgentData: Fields | undefined;
  const enrich = (event: EventContext) => {
    const { context } = event.event;
    const search = searchText(fieldsOf(context.page).search);
    context.userAgent = navigator.userAgent;
    context.userAgentData = userAgentData;
    context.locale ??= navigator.language;
    context.library ??= { ...library };
    if (search) {
      context.campaign ||= campaign(search);
    }
    const id = ampId();
    if (id) {
      context.amp = { id };
    }
    const store = persist && !signal?.aborted ? cookieStore() : undefined;
    const referrer = adReferrer(search) ?? store?.get(referrerKey);
    if (isFields(referrer)) {
      context.referrer = { ...fieldsOf(context.referrer), ...referrer };
      store?.set(referrerKey, referrer);
    }
    context.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return event;
  };
  return {
    isLoaded: () => true,
    async load() {
      const data = await readAgentData(clientHints);
      userAgentData = data && mapAgentData(data);
    },
    name: "Page Enrichment",
    type: "before",
    version: "0.1.0",
    ...everyEvent(enrich),
  };
};
