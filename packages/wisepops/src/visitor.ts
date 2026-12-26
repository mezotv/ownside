import {
  fieldsOf,
  isFields,
  isFlag,
  isNumber,
  isText,
  listOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Logger } from "./logger.js";
import { formType, nextTask } from "./network.js";
import type { Network } from "./network.js";
import type { Pageview } from "./page.js";
import { cookieValue } from "./providers.js";
import type { Provider } from "./providers.js";
import { hostOf, service } from "./site.js";
import type { WisepopsSite } from "./site.js";

const name = "wisepops_visitor";
const uuidLength = 36;

export interface Release extends Fields {
  active?: boolean;
  name: string;
}
/** A popup of the second generation that the service chose for this visitor. */
export interface PopupChoice {
  campaignId: number | string;
  variantId: number | string | null;
}
export interface Visitor {
  audienceIds: Value[];
  id: string;
  landingUrl?: string;
  /** Undefined when the account has no notification feed. */
  notifications?: Fields[];
  popups: PopupChoice[];
  pushSubscribed?: boolean;
  referrer?: string;
  releases: Release[];
  sessionId?: string;
}

const releaseIn = (value: Value): Release[] => {
  const { active, context, name: title } = fieldsOf(value);
  if (!isText(title)) {
    return [];
  }
  const workspace = textOf(fieldsOf(context).workspace);
  return [
    {
      ...fieldsOf(value),
      ...(isFlag(active) ? { active } : undefined),
      name: workspace ? `${title}_${workspace}` : title,
    },
  ];
};
const idIn = (value: Value) =>
  isText(value) || isNumber(value) ? value : null;
const choiceIn = (value: Value): PopupChoice[] => {
  const { campaignId, variantId } = fieldsOf(value);
  const campaign = idIn(campaignId);
  return campaign === null
    ? []
    : [{ campaignId: campaign, variantId: idIn(variantId) }];
};
const visitorIn = (answer: Fields): Visitor => {
  const { subscribed } = fieldsOf(answer.push);
  const visitor: Visitor = {
    audienceIds: listOf(answer.audienceIds),
    id: String(answer.id),
    popups: listOf(answer.popups_v2).flatMap(choiceIn),
    releases: listOf(answer.releases).flatMap(releaseIn),
  };
  const landingUrl = textOf(answer.landing_url);
  const referrer = textOf(answer.referrer);
  const sessionId = textOf(answer.session_id);
  if (Array.isArray(answer.notifications)) {
    visitor.notifications = answer.notifications.filter(isFields);
  }
  if (isFlag(subscribed)) {
    visitor.pushSubscribed = subscribed;
  }
  return Object.assign(
    visitor,
    landingUrl === undefined ? undefined : { landingUrl },
    referrer === undefined ? undefined : { referrer },
    sessionId === undefined ? undefined : { sessionId }
  );
};
const savedIds = (raw: string | null, siteId: string): Fields => {
  const parsed = parseFields(raw);
  if (parsed) {
    return parsed;
  }
  // Earlier versions stored the bare ID.
  return raw?.length === uuidLength ? { [siteId]: raw } : {};
};

/** The visitor ID and everything that the service returns with it. */
export const createVisitor = (
  initial: Provider,
  { site, logger }: { logger: Logger; site: WisepopsSite }
) => {
  let provider = initial;
  const { siteId } = site;
  const raw =
    provider.get(name) ??
    cookieValue(name) ??
    cookieValue(`wisepops-${siteId}-visitor`) ??
    (site.websiteId
      ? cookieValue(`wisp-https://notifications.wisepops.com-${site.websiteId}`)
      : null);
  const ids = savedIds(raw, siteId);
  const first = Promise.withResolvers<null>();
  let current: Visitor | undefined;
  const save = () => provider.set(name, JSON.stringify(ids), false);
  return {
    current: () => current,
    /** Ask for the visitor of this page view. */
    async load(network: Network, pageview: Pageview, context: Fields) {
      const customer = hostOf(window).Shopify?.checkout?.customer_id;
      const known = textOf(ids[siteId]) ?? "";
      const url = `${service}/id?h=${siteId}&vid=${known}&eid=${customer ?? ""}`;
      try {
        const response = await network.fetch(url, {
          body: JSON.stringify({ ...context, pageviewId: pageview.id() }),
          headers: formType,
          method: "POST",
        });
        const answer = parseFields(await response.text());
        if (!answer) {
          throw new TypeError("The visitor answer is not a record");
        }
        current = visitorIn(answer);
        first.resolve(null);
        ids[siteId] = current.id;
        save();
        // Whatever waited for the visitor goes out before the page view.
        await nextTask();
      } catch {
        logger.log("error", "Failed to fetch visitor");
      }
    },
    /** Wait for the first answer, then return the latest one. */
    async ready() {
      await first.promise;
      if (!current) {
        throw new Error("The visitor is missing");
      }
      return current;
    },
    save,
    use(next: Provider) {
      provider.remove(name);
      provider = next;
      save();
    },
  };
};
export type Visitors = ReturnType<typeof createVisitor>;
