import { fieldsOf, isNumber, parseFields } from "@ownside/core/values";

import { addQuery } from "./addresses.js";
import { dateAndTime, inFuture, SECOND } from "./clock.js";
import type { HitSender } from "./hits.js";
import { NAMES } from "./names.js";
import type { Site } from "./site.js";

const report = (site: Site, hits: HitSender) =>
  hits.send(
    Object.fromEntries([
      ["event", "l2p"],
      ["event_type", "high"],
      ["date", dateAndTime()],
      ["partner_name", site.settings.partner.pName],
      ["user_id", site.visitor.id],
      ["session_id", site.session.id],
      [
        "attributes",
        Object.fromEntries([
          ["c", 0],
          ["score", "0"],
          ["threshold", "0"],
          ["isMobile", String(site.device.isMobile)],
          ["campId", "0"],
          ["version", "0"],
        ]),
      ],
    ])
  );
/** Ask Insider how likely the visitor is to buy, from the second page view on. */
export const predictPurchase = (site: Site, hits: HitSender) => {
  const { device, hosts, network, settings, store } = site;
  if (site.flow.analyticsOnly || !settings.features.purchaseLikelihood) {
    return;
  }
  const isKnown = Boolean(store.get(NAMES.purchaseLikely));
  const canAsk = Boolean(store.session.get(NAMES.firstPageView));
  if (isKnown || !canAsk || store.get(NAMES.purchaseAsked)) {
    return;
  }
  const url = addQuery(hosts.inference, [
    ["pid", settings.partner.pId],
    ["uid", String(site.visitor.id)],
    ["sid", site.session.id ?? ""],
    ["a", device.isMobile ? "ltpm" : "ltpd"],
  ]);
  network.get(`${url}&`, ({ ok, text }) => {
    if (!ok) {
      return;
    }
    const reply = parseFields(text);
    const { prediction } = fieldsOf(reply?.data);
    const isLikely =
      Boolean(reply?.success) && isNumber(prediction) && prediction > 0;
    store.set(NAMES.purchaseLikely, isLikely);
    if (isLikely && !store.get(NAMES.purchaseReported)) {
      report(site, hits);
      store.set(NAMES.purchaseReported, 1);
    }
  });
  store.set(NAMES.purchaseAsked, true, { expires: inFuture(15 * SECOND) });
};
