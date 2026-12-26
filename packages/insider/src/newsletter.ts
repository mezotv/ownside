import { fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { pageParameter } from "./addresses.js";
import { SHOWN } from "./campaigns.js";
import { inDays, inFuture, MINUTE, nowSeconds } from "./clock.js";
import { LOG } from "./logs.js";
import type { Logs } from "./logs.js";
import { NAMES, NEWSLETTER_PREFIX } from "./names.js";
import type { Site } from "./site.js";
import { leadingNumber } from "./text.js";

const salesforceLogs = "https://log.api.useinsider.com/v1/salesforce";

/** Credit an order to the newsletter that brought the visitor to the shop. */
export const createNewsletter = (site: Site, logs: Logs) => {
  const { flow, network, session, settings, shop, store } = site;
  const stored = () =>
    store
      .entries()
      .filter(({ name }) => name.includes(NEWSLETTER_PREFIX))
      .map((entry) => ({ ...entry, data: fieldsOf(entry.value) }));

  const joinSalesforce = () => {
    if (pageParameter("sf_email") === "true") {
      const now = nowSeconds();
      store.set(
        NAMES.salesforce,
        {
          joDa: now,
          sfJoined: true,
          sfJourneyId: pageParameter("sf_journey_id"),
          sfJourneyName: pageParameter("journey_name"),
          sfPartner: pageParameter("partner"),
          sfSessionId: session.id,
          sfStep1Displayed: true,
          viDa: now,
        },
        { expires: inDays(182.5) }
      );
    }
  };
  const joinNewsletter = () => {
    const id = pageParameter("insNltCmpId");
    const isNewsletter =
      pageParameter("isInsNltCmp") === "1" ||
      pageParameter("isInsNltCmpg") === "1";
    if (!id || !isNewsletter) {
      return;
    }
    // Only the newest newsletter counts.
    for (const { data, expires, name } of stored()) {
      if (String(data.campId) !== id) {
        store.set(name, { ...data, joined: false }, { expires });
      }
    }
    const now = nowSeconds();
    const minutes = leadingNumber(pageParameter("insNltSldt")) || 0;
    store.set(
      NEWSLETTER_PREFIX + id,
      {
        [SHOWN]: true,
        campId: id,
        insNltIId: pageParameter("insNltIId"),
        isEmailRecommendationCampaign: pageParameter("isInsEmRcm"),
        joDa: now,
        joined: true,
        sId: session.id,
        viDa: now,
      },
      { expires: minutes ? inFuture(Math.trunc(minutes) * MINUTE) : undefined }
    );
  };
  const salesTypeOf = (data: Fields) => {
    const { ecgd = 0, ecvt } = settings.partner;
    const isRecent =
      ecgd > 0 && (nowSeconds() - Number(data.joDa)) / 3600 <= ecgd;
    if (!ecvt && !isRecent && data.sId !== session.id) {
      return "email-non-session-sales";
    }
    return data.isEmailRecommendationCampaign
      ? "newsletter-recommendation-sales"
      : "variation-sales";
  };
  return {
    /** Remember the newsletter whose link the visitor opened. */
    remember() {
      if (!flow.analyticsOnly) {
        joinNewsletter();
        joinSalesforce();
      }
    },
    sell() {
      if (flow.analyticsOnly) {
        return;
      }
      for (const { data } of stored()) {
        if (data.joined) {
          logs.send(LOG.campaign, {
            ...logs.sale(),
            campId: data.campId,
            category: data.insNltIId,
            insNltIId: data.insNltIId,
            joDa: data.joDa,
            productId: data.joDa,
            referer: shop.cartAmount,
            salesType: salesTypeOf(data),
          });
        }
      }
      const salesforce = fieldsOf(store.get(NAMES.salesforce));
      if (salesforce.sfSessionId && salesforce.sfSessionId === session.id) {
        network.postJson(salesforceLogs, {
          ...logs.base(),
          ...logs.sale(),
          event: "sales",
          journey_id: salesforce.sfJourneyId,
          journey_name: salesforce.sfJourneyName,
          partner: salesforce.sfPartner,
          productName: "email",
          revenue: shop.cartAmount,
          timestamp: salesforce.joDa,
        });
      }
    },
  };
};
export type Newsletter = ReturnType<typeof createNewsletter>;
