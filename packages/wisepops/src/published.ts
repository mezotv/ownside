import {
  isFields,
  listOf,
  numberOf,
  parseValue,
  textOf,
} from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import { decodeBase64Url } from "./base64.js";
import { service } from "./site.js";
import type { Goal, WisepopsSettings, WisepopsSite } from "./site.js";

/** Everything that Wisepops writes into a loader. */
type Published = Required<Omit<WisepopsSite, "siteId">>;

const goalTypes = [
  "CLICK",
  "JAVASCRIPT",
  "URL",
  "WEB_PUSH_SUBSCRIPTION",
] as const;
/** The loader starts with six texts in a row: IDs, settings, push key and goals. */
const constants =
  /[\w$]+=`(?<siteId>[^`]+)`,[\w$]+=`(?<websiteId>[^`]*)`,[\w$]+=`(?<accountId>\d+)`,[\w$]+=`(?<settings>[\w+/=]*)`,[\w$]+=`(?<pushKey>[\w-]*)`,[\w$]+=`(?<goals>[\w+/=]*)`/u;

const decode = (text: string) =>
  parseValue(new TextDecoder().decode(decodeBase64Url(text)));
const isRecordOrMissing = (value: Value) =>
  value === undefined || value === null || isFields(value);
const goalOf = (value: Value): Goal | undefined => {
  if (!isFields(value)) {
    return;
  }
  const hash = textOf(value.hash);
  const type = goalTypes.find((known) => known === value.type);
  return hash && type
    ? {
        attributeRevenue: numberOf(value.attributeRevenue) ?? null,
        hash,
        trackSelector: textOf(value.trackSelector) ?? null,
        trackUrl: textOf(value.trackUrl) ?? null,
        type,
      }
    : undefined;
};

/** Find the values of an account in its loader. The loader itself never runs. */
export const readLoader = (loader: string, siteId: string): Published => {
  const found = constants.exec(loader)?.groups;
  if (!found) {
    throw new Error("the loader does not have the expected form");
  }
  if (found.siteId !== siteId) {
    throw new Error("the loader belongs to another site");
  }
  const settings = decode(found.settings ?? "");
  const goals = decode(found.goals ?? "");
  if (
    !isFields(settings) ||
    !isRecordOrMissing(settings.notifications) ||
    !isRecordOrMissing(settings.push) ||
    !Array.isArray(goals)
  ) {
    throw new Error("the settings in the loader are not readable");
  }
  return {
    accountId: found.accountId ?? "",
    goals: listOf(goals)
      .map(goalOf)
      .filter((goal) => goal !== undefined),
    pushKey: found.pushKey ?? "",
    // SAFETY: The groups of settings are records, and every member in them is optional.
    settings: settings as WisepopsSettings,
    websiteId: found.websiteId ?? "",
  };
};

const loaderAddress = (siteId: string) =>
  // The address of the snippet redirects here, but without permission for other origins.
  `${service}/h/${encodeURIComponent(siteId)}/loader.js?v=3`;
const download = async (siteId: string, signal: AbortSignal) => {
  const response = await fetch(loaderAddress(siteId), {
    credentials: "omit",
    signal,
  });
  if (!response.ok) {
    throw new Error(`the service answered with status ${response.status}`);
  }
  return readLoader(await response.text(), siteId);
};
/** Whether the page brought the values of its loader. */
const isComplete = (site: WisepopsSite) =>
  [
    site.accountId,
    site.goals,
    site.pushKey,
    site.settings,
    site.websiteId,
  ].some((value) => value !== undefined);

/** Start with the values of the page, or read them from the loader first. */
export const createSiteLoader = <Site extends WisepopsSite>(
  site: Site,
  begin: (complete: Site) => void
) => {
  let controller: AbortController | undefined;
  let pending: Promise<void> | undefined;
  const load = async ({ signal }: AbortController) => {
    let complete = site;
    try {
      complete = { ...site, ...(await download(site.siteId, signal)) };
    } catch (error) {
      if (!signal.aborted) {
        const reason = error instanceof Error ? error.message : String(error);
        console.warn(
          `[wisepops] Could not read the settings of the site: ${reason}. Goals, bells and web push stay off. Pass \`goals\`, \`settings\` and \`pushKey\` instead.`
        );
      }
    }
    if (!signal.aborted) {
      controller = undefined;
      begin(complete);
    }
  };
  return {
    get loading() {
      return controller !== undefined;
    },
    async settled() {
      await pending;
    },
    start() {
      if (isComplete(site)) {
        begin(site);
        return;
      }
      controller = new AbortController();
      pending = load(controller);
    },
    stop() {
      controller?.abort();
      controller = undefined;
    },
  };
};
