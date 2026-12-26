import type { Fields } from "@ownside/core/values";

import { createId } from "./checks.js";
import type { Log } from "./log.js";
import { detailsOf, pageParams } from "./params.js";
import type { Requests } from "./request.js";
import type { Config } from "./settings.js";
import type { Transport } from "./transport.js";
import type {
  DeliveryRequest,
  OfferItem,
  RequestDetails,
  TargetHost,
} from "./types.js";

interface Tools {
  host: TargetHost;
  log: Log;
  requests: Requests;
  settings: () => Config;
  transport: Transport;
}
/** A visit to a view, or another render of the same view. */
export interface ViewVisit {
  impressionId: string;
  name: string;
  page: boolean;
}

const notificationOf = (
  { order, parameters, product, profileParameters }: RequestDetails,
  type: string,
  tokens: string[] = []
): Fields => ({
  id: createId(),
  order,
  parameters,
  product,
  profileParameters,
  timestamp: Date.now(),
  type,
  ...(tokens.length > 0 && { tokens }),
});

/** Report displays and clicks to Target. */
export const createNotifications = (tools: Tools) => {
  const { host, log, requests, settings, transport } = tools;
  const paramsFor = (mbox: string | undefined) =>
    pageParams(host, settings(), mbox);
  const requestFor = (consumer: string | undefined): DeliveryRequest => {
    const analytics = requests.analytics(consumer, {});
    return {
      context: { beacon: true },
      ...(analytics && { experienceCloud: { analytics } }),
    };
  };
  const send = async (
    consumer: string | undefined,
    params: Fields,
    notifications: Fields[],
    impressionId?: string
  ) => {
    const request = requests.prepareNow(requestFor(consumer), params);
    const complete = {
      ...request,
      notifications,
      ...(impressionId && { impressionId }),
    };
    log.debug("notification", complete);
    log.trace({ request: complete });
    return await transport.beacon(complete);
  };
  /** Report an event that belongs to the page, one mbox or one view. */
  const sendEvent = async (
    source: string | undefined,
    type: string,
    token: string,
    subject: Fields = {}
  ) => {
    const params = paramsFor(source);
    const notification = notificationOf(detailsOf(params), type, [token]);
    await send(createId(), params, [{ ...notification, ...subject }]);
  };
  return {
    mboxEvent: (name: string, type: string, token: string) =>
      sendEvent(name, type, token, { mbox: { name } }),
    async mboxesShown(shown: { item: OfferItem; tokens: string[] }[]) {
      const notifications = shown
        .filter(({ tokens }) => tokens.length > 0)
        .map(({ item, tokens }) => ({
          ...notificationOf(item, "display", tokens),
          mbox: { name: item.name, state: item.state },
        }));
      if (notifications.length > 0) {
        await send(settings().globalMboxName, {}, notifications);
      }
    },
    pageEvent: (_name: string, type: string, token: string) =>
      sendEvent(settings().globalMboxName, type, token),
    /** Send the notifications that the page made itself. */
    sendGiven: (consumer: string | undefined, notifications: Fields[]) =>
      send(consumer, {}, notifications),
    /** Report an event for an mbox that nothing was shown for. */
    track(mbox: string, type: string, given: Fields) {
      const params = { ...paramsFor(mbox), ...given };
      const notification = notificationOf(detailsOf(params), type);
      return send(mbox, params, [{ ...notification, mbox: { name: mbox } }]);
    },
    viewEvent: (name: string, type: string, token: string) =>
      sendEvent(settings().globalMboxName, type, token, { view: { name } }),
    async viewShown(view: OfferItem, tokens: string[]) {
      const { impressionId, name, state } = view;
      const notification = notificationOf(view, "display", tokens);
      await send(
        name,
        {},
        [{ ...notification, view: { name, state } }],
        impressionId
      );
    },
    /** Report a view that has no offers, once other services have answered. */
    async viewVisited({ impressionId, name }: ViewVisit) {
      const params = paramsFor(settings().globalMboxName);
      const notification = notificationOf(detailsOf(params), "display");
      try {
        const request = await requests.prepare(requestFor(name), params);
        await transport.beacon({
          ...request,
          impressionId,
          notifications: [{ ...notification, view: { name } }],
        });
      } catch (error) {
        log.debug("View notification was not sent", String(error));
      }
    },
  };
};
export type Notifications = ReturnType<typeof createNotifications>;
