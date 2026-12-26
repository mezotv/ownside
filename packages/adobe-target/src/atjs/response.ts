import type { Fields } from "@ownside/core/values";

import {
  isEmpty,
  isFilled,
  isHolder,
  isWord,
  listIn,
  present,
} from "./checks.js";
import type { Identity } from "./identity.js";
import type { Log } from "./log.js";
import { actionsOf, readOption } from "./options.js";
import type { Config } from "./settings.js";
import type {
  DeliveryRequest,
  DeliveryResponse,
  OfferItem,
  OfferMetric,
  OfferOption,
} from "./types.js";

interface Tools {
  identity: Identity;
  log: Log;
  settings: () => Config;
  signal: AbortSignal;
}

export const itemsIn = ({ execute, prefetch }: DeliveryResponse) => ({
  mboxes: listIn(execute?.mboxes),
  metrics: listIn(prefetch?.metrics),
  pageLoad: execute?.pageLoad,
  prefetched: listIn(prefetch?.mboxes),
  views: listIn(prefetch?.views),
});
const allItems = (response: DeliveryResponse): OfferItem[] => {
  const { mboxes, pageLoad, prefetched, views } = itemsIn(response);
  return [pageLoad ?? {}, ...mboxes, ...prefetched, ...views];
};
export const responseTokens = (response: DeliveryResponse): Fields[] =>
  allItems(response)
    .flatMap(({ options }) => listIn(options))
    .flatMap(({ responseTokens: tokens }) => (tokens ? [tokens] : []));
export const analyticsDetails = (response: DeliveryResponse): Fields[] =>
  [
    ...allItems(response),
    // SAFETY: Metrics can carry details for Analytics as the other items do.
    ...(itemsIn(response).metrics as OfferItem[]),
  ].flatMap(({ analytics }) =>
    analytics && !isEmpty(analytics) ? [analytics] : []
  );

/** The address of the first redirect among the offers for this page. */
export const redirectIn = (response: DeliveryResponse) => {
  const { mboxes, pageLoad } = itemsIn(response);
  const options = [pageLoad ?? {}, ...mboxes].flatMap((item) =>
    listIn(item.options)
  );
  const found = [...options, ...options.flatMap(actionsOf)].find(
    ({ type }) => type === "redirect"
  );
  return isFilled(found?.content) ? found.content : undefined;
};

const always = () => true;
const isMetric = ({ eventToken, type }: OfferMetric) =>
  isFilled(type) && isFilled(eventToken);
const isPlacedMetric = (metric: OfferMetric) =>
  isMetric(metric) && isFilled(metric.selector);
const withToken = ({ eventToken }: OfferOption) => isFilled(eventToken);

const detailsFrom = (item: OfferItem | undefined) =>
  item && {
    order: item.order,
    parameters: item.parameters,
    product: item.product,
    profileParameters: item.profileParameters,
  };

const isNamed = ({ name }: OfferItem) => isFilled(name);

export const createReader = ({ identity, log, settings, signal }: Tools) => {
  const offersOf = async (
    { metrics, options }: OfferItem,
    accepts: (option: OfferOption) => boolean,
    follows: (metric: OfferMetric) => boolean
  ) => {
    const { timeout } = settings();
    const read = await Promise.all(
      listIn(options)
        .filter((option) => isHolder(option) && accepts(option))
        .map((option) => readOption(option, { log, signal, timeout }))
    );
    const found = {
      metrics: listIn(metrics).filter(follows),
      options: read.flat(),
    };
    return {
      ...(found.options.length > 0 && { options: found.options }),
      ...(found.metrics.length > 0 && { metrics: found.metrics }),
    };
  };

  /** Keep the usable parts of an answer, in the form that the page receives. */
  return async (
    request: DeliveryRequest,
    response: DeliveryResponse
  ): Promise<DeliveryResponse> => {
    for (const { trace } of [
      ...allItems(response),
      ...listIn(response.notifications),
    ]) {
      if (trace && !isEmpty(trace)) {
        log.traceAnswer(trace);
      }
    }
    identity.remember(response.id?.tntId);
    const { mboxes, metrics, pageLoad, prefetched, views } = itemsIn(response);
    const page = isHolder(pageLoad)
      ? {
          analytics: pageLoad.analytics,
          ...(await offersOf(pageLoad, always, isPlacedMetric)),
        }
      : undefined;
    const executed = await Promise.all(
      mboxes.filter(isNamed).map(async (mbox) => ({
        analytics: mbox.analytics,
        name: mbox.name,
        ...(await offersOf(mbox, always, isMetric)),
      }))
    );
    const waiting = await Promise.all(
      prefetched
        .filter((mbox) => isNamed(mbox) && present(mbox.index))
        .map(async (mbox) => ({
          analytics: mbox.analytics,
          name: mbox.name,
          state: mbox.state,
          ...detailsFrom(
            listIn(request.prefetch?.mboxes).find(
              ({ index, name }) => index === mbox.index && name === mbox.name
            )
          ),
          ...(await offersOf(mbox, withToken, isMetric)),
        }))
    );
    const shown = await Promise.all(
      views.filter(isNamed).map(async (view) => ({
        analytics: view.analytics,
        name: view.name?.toLowerCase(),
        state: view.state,
        ...detailsFrom(listIn(request.prefetch?.views)[0]),
        ...(await offersOf(view, withToken, isPlacedMetric)),
      }))
    );
    const followed = metrics.filter(isPlacedMetric);
    const execute = {
      ...(page && { pageLoad: page }),
      ...(executed.length > 0 && { mboxes: executed }),
    };
    const prefetch = {
      ...(waiting.length > 0 && { mboxes: waiting }),
      ...(shown.length > 0 && { views: shown }),
      ...(followed.length > 0 && { metrics: followed }),
    };
    const { decisioningMethod, remoteMboxes, remoteViews } = response;
    const meta = {
      ...(isHolder(remoteMboxes) && { remoteMboxes }),
      ...(isHolder(remoteViews) && { remoteViews }),
      ...(isWord(decisioningMethod) && { decisioningMethod }),
    };
    const notifications = listIn(response.notifications).flatMap(({ id }) =>
      isFilled(id) ? [{ id }] : []
    );
    return {
      ...(!isEmpty(execute) && { execute }),
      ...(!isEmpty(prefetch) && { prefetch }),
      ...(!isEmpty(meta) && { meta }),
      ...(notifications.length > 0 && { notifications }),
    };
  };
};
export type ReadResponse = ReturnType<typeof createReader>;
