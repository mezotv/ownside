import { fieldsOf, isText } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { isInAddress, pageParameter } from "./addresses.js";
import type { Analytics } from "./analytics.js";
import { SHOWN } from "./campaigns.js";
import type { Campaigns } from "./campaigns.js";
import {
  DAY,
  inDays,
  inFuture,
  localDateAndTime,
  MINUTE,
  nowSeconds,
  SECOND,
} from "./clock.js";
import { EVENTS } from "./events.js";
import { LOG } from "./logs.js";
import type { Logs } from "./logs.js";
import { JOURNEY_PREFIX } from "./names.js";
import type { Resolver } from "./resolver.js";
import type { Site } from "./site.js";
import type { Triggers } from "./triggers.js";

const products = ["journey-on-site-trigger"];
/** The number that Insider's collector uses for a sale. */
const sale = 5;
const channels = {
  EM: "email",
  SMS: "sms",
  WAB: "whatsapp-business",
  WP: "web-push",
} as const;
const joinName = new RegExp(
  `ins-journey-(?:${Object.values(channels).join("|")})-join-\\d+`,
  "u"
);

export interface ChannelJoin {
  channel: keyof typeof channels;
  /** The campaign that sent the message. */
  eventId: string;
  journeyId: number | string;
  response?: string | undefined;
}

/** Follow visitors through the journeys that the account builds in Architect. */
export const createArchitect = (
  site: Site,
  parts: { analytics: Analytics; campaigns: Campaigns; logs: Logs }
) => {
  const { bus, hosts, network, settings, shop, store } = site;
  const { analytics, campaigns, logs } = parts;
  const list = settings.campaigns.architect;
  const partnerName = settings.partner.pName;

  const mainOf = (journey: number | string) =>
    list.find(
      ({ architectId, isMainVariation }) =>
        architectId === journey && isMainVariation
    );
  const hasJoined = (journey: number | string) =>
    Boolean(fieldsOf(store.get(`${JOURNEY_PREFIX}${journey}`))[SHOWN]);
  const activate = (journey: number | string) => {
    if (hasJoined(journey)) {
      return;
    }
    const main = mainOf(journey);
    if (main && !campaigns.isControlGroup(main.id)) {
      bus.dispatch(EVENTS.interaction, {
        builderId: campaigns.builderOf(main.id) ?? false,
        campaignId: main.id,
        status: SHOWN,
      });
    }
    store.update(
      `${JOURNEY_PREFIX}${journey}`,
      {
        [SHOWN]: true,
        campaignId: main?.id ?? null,
        journeyId: journey,
        viDa: nowSeconds(),
      },
      campaigns.expiry(main)
    );
    bus.dispatch("architect:joined", journey);
    analytics.send({ campaignId: main?.id ?? null, type: "impression" });
  };
  const join = (journey: number | string) => {
    activate(journey);
    network.postJson(hosts.onSite, {
      journeyId: journey,
      partnerName,
      userId: site.visitor.id,
    });
  };

  /** The latest message of each journey that brought the visitor to the shop. */
  const latestJoins = () => {
    const latest = new Map<string, Fields>();
    for (const { name, value } of store.entries()) {
      if (joinName.test(name)) {
        const found: Fields = {
          joinDate: inFuture(-14 * DAY),
          ...fieldsOf(value),
        };
        const known = latest.get(String(found.journeyId));
        if (!known || Number(known.joinDate) <= Number(found.joinDate)) {
          latest.set(String(found.journeyId), found);
        }
      }
    }
    return [...latest.values()];
  };

  return {
    /** Remember which message brought the visitor to the shop. */
    remember({ channel, eventId, journeyId, response }: ChannelJoin) {
      const minutes = mainOf(journeyId)?.conversionDuration;
      store.set(
        `ins-journey-${channels[channel]}-join-${eventId}`,
        {
          campaignId: Number(eventId),
          eventCode: `${channel}:${eventId}`,
          joinDate: nowSeconds() * SECOND,
          journeyId,
          ...(response !== undefined && { responseType: response }),
          userId: site.visitor.id,
        },
        { expires: minutes ? inFuture(minutes * MINUTE) : inDays(14) }
      );
    },
    /** Read the journey from the address of the page. */
    rememberAddress() {
      if (site.flow.analyticsOnly || !isInAddress("journeyId")) {
        return;
      }
      const isPush = isInAddress("pushCode");
      const event = isPush
        ? pageParameter("pushCode").split(":")[1]
        : pageParameter("campaignId");
      this.remember({
        channel: isPush ? "WP" : "EM",
        eventId: String(Number(event)),
        journeyId: Number(pageParameter("journeyId")),
      });
    },
    /** Credit an order to the journeys. */
    sell() {
      if (site.flow.analyticsOnly) {
        return;
      }
      const others: Fields[] = [];
      for (const found of latestJoins()) {
        if (isText(found.eventCode) && found.eventCode.includes("WP")) {
          logs.send(LOG.pushSales, {
            campId: found.campaignId,
            logType: "sales-from-click",
            otherProperties: { ...logs.sale(), ...logs.price() },
            userId: site.visitor.earlier,
          });
        } else {
          others.push({
            actionCode: sale,
            amount: shop.cartAmount,
            date: localDateAndTime(),
            partnerName,
            ...found,
          });
        }
      }
      if (others.length > 0) {
        network.postJson(hosts.collector, others);
      }
    },
    showAll(resolver: Resolver, triggers: Triggers) {
      for (const campaign of resolver.resolve(list, products)) {
        const { architectId } = campaign;
        if (architectId !== undefined && !hasJoined(architectId)) {
          triggers.show(campaign, () => join(architectId));
        }
      }
    },
  };
};
export type Architect = ReturnType<typeof createArchitect>;
