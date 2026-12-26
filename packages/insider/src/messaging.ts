import { fieldsOf, isNumber, isText, parseFields } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { isInAddress, pageParameter } from "./addresses.js";
import type { Architect } from "./architect.js";
import type { Campaigns } from "./campaigns.js";
import { inDays, nowSeconds } from "./clock.js";
import { EVENTS } from "./events.js";
import { LOG } from "./logs.js";
import type { Logs } from "./logs.js";
import { SMS_PREFIX, WHATSAPP_PREFIX } from "./names.js";
import type { Site } from "./site.js";
import { decodeText } from "./text.js";

const sms = 76;
const routerPrefix = "ins-msKey-";
const answers = new Set(["first", "other", "second", "third"]);

/** Which button of the message the visitor pressed. */
const readResponse = () => {
  const response = pageParameter("mR");
  if (!response) {
    return "click";
  }
  return answers.has(response) ? response : undefined;
};
const saleTypeOf = ({ messageType, response }: Fields) => {
  if (messageType === "rcs") {
    return "mobile-messaging-rcs-sales";
  }
  return isText(response) && answers.has(response)
    ? `whatsapp-business-${response}-sales`
    : "sales-from-click";
};
/** The parameter that appears first in the address of the page. */
const readLink = () =>
  ["waId", "mmId", "msKey"]
    .filter((name) => isInAddress(name))
    .toSorted(
      (left, right) =>
        location.href.indexOf(left) - location.href.indexOf(right)
    )
    .at(0);

/** Credit visits and orders to WhatsApp and text messages. */
export const createMessaging = (
  site: Site,
  parts: { architect: Architect; campaigns: Campaigns; logs: Logs }
) => {
  const { bus, flow, hosts, network, store } = site;
  const { architect, campaigns, logs } = parts;

  const save = (
    id: string,
    isWhatsApp: boolean,
    { cci: card, mT: type }: Fields = {}
  ) => {
    const messageType = type || pageParameter("mT");
    store.update(
      (isWhatsApp ? WHATSAPP_PREFIX : SMS_PREFIX) + id,
      {
        joDa: nowSeconds(),
        response: readResponse(),
        salesLogSentDate: null,
        ...(messageType && { messageType }),
        ...(isWhatsApp && { cci: card || pageParameter("cci") || "0" }),
      },
      campaigns.expiry(campaigns.get(id)) ?? inDays(14)
    );
  };
  const joinJourney = (id: string, isWhatsApp: boolean, journey: Value) => {
    if (journey) {
      architect.remember({
        channel: isWhatsApp ? "WAB" : "SMS",
        eventId: id,
        journeyId: isNumber(journey) ? journey : String(journey),
        response: readResponse(),
      });
    }
  };
  /** Short links only have a key. Insider's router knows the message behind it. */
  const askRouter = (key: string) => {
    if (!key || store.get(routerPrefix + key)) {
      return;
    }
    network.postJson(hosts.router, { msKey: key }, {}, ({ text }) => {
      const reply = parseFields(text);
      if (reply?.cId === undefined) {
        return;
      }
      const id = String(reply.cId);
      const isWhatsApp = reply.pType !== sms;
      joinJourney(id, isWhatsApp, reply.jId);
      const profile = reply.ins_iid ?? reply.insUuid;
      if (profile !== undefined) {
        bus.dispatch(EVENTS.profileKnown, decodeText(String(profile)));
      }
      save(id, isWhatsApp, reply);
      store.set(routerPrefix + key, true, { expires: inDays(1) });
    });
  };
  return {
    /** Remember the message whose link the visitor opened. */
    remember() {
      const link = flow.analyticsOnly ? undefined : readLink();
      if (link === undefined) {
        return;
      }
      if (link === "msKey") {
        askRouter(pageParameter("msKey"));
        return;
      }
      const id = decodeText(pageParameter(link));
      if (id) {
        joinJourney(id, link === "waId", decodeText(pageParameter("jId")));
        save(id, link === "waId");
      }
    },
    /** Credit an order to the messages. Each message counts once. */
    sell() {
      if (flow.analyticsOnly) {
        return;
      }
      for (const [prefix, type] of [
        [WHATSAPP_PREFIX, LOG.whatsApp],
        [SMS_PREFIX, LOG.messaging],
      ] as const) {
        for (const { name, value } of store.entries()) {
          const data = fieldsOf(value);
          if (name.includes(prefix) && data.joDa && !data.salesLogSentDate) {
            const id = name.split("-").at(2);
            logs.send(type, {
              ...logs.price(),
              ...logs.sale(),
              campId: id,
              logType: saleTypeOf(data),
              ...(prefix === WHATSAPP_PREFIX && { card: Number(data.cci) }),
            });
            store.update(prefix + String(id), {
              joDa: null,
              salesLogSentDate: nowSeconds(),
            });
          }
        }
      }
    },
  };
};
export type Messaging = ReturnType<typeof createMessaging>;
