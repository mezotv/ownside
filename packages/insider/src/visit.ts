import { isNumber, isText, listOf, parseFields } from "@ownside/core/values";

import { joinPairs, pageLocation, pageReferrer } from "./addresses.js";
import { inDays, inFuture, MINUTE, nowSeconds } from "./clock.js";
import { EVENTS } from "./events.js";
import { NAMES } from "./names.js";
import type { Site } from "./site.js";
import { isMissing } from "./text.js";

const visitGap = 30 * 60;
/** Remember where the visit started and when the visitor was here before. */
export const rememberVisit = ({ flow, rules, store }: Site) => {
  store.set(NAMES.currency, rules("getCurrency"), { expires: inDays(1) });
  if (flow.analyticsOnly) {
    return;
  }
  if (!store.get(NAMES.landingPage)) {
    store.set(NAMES.landingPage, pageLocation(), { expires: inDays(30) });
  }
  if (store.get(NAMES.sourceUrl) === null) {
    store.set(NAMES.sourceUrl, pageReferrer(), { expires: inDays(30) });
  }
  const visits = listOf(store.get(NAMES.visits));
  const last = visits.at(-1);
  if (nowSeconds() - (isNumber(last) ? last : 0) > visitGap) {
    store.set(NAMES.visits, [...visits, nowSeconds()], {
      allowNumbers: true,
      expires: inDays(365),
    });
  }
  if (!rules("isUserLoggedIn")) {
    store.remove(NAMES.loggedIn);
    return;
  }
  if (!store.get(NAMES.loggedIn) && store.get(NAMES.visits) !== null) {
    store.session.set(NAMES.loginPending, 1);
  }
  store.set(NAMES.loggedIn, 1, { expires: inDays(365) });
};

/** Ask Insider where the visitor is, once a day. */
export const locate = ({ bus, flow, hosts, network, store }: Site) => {
  if (flow.analyticsOnly || store.get(NAMES.userLocation)) {
    return;
  }
  network.get(`${hosts.location}&`, ({ ok, text }) => {
    const place = ok ? parseFields(text) : undefined;
    // "countrName" is the spelling that the service uses.
    if (!place || isMissing(place.countryCode) || isMissing(place.countrName)) {
      return;
    }
    store.set(
      NAMES.userLocation,
      {
        cName: place.countrName,
        city: place.cityName || "",
        country: place.countryCode,
        geoId: place.cityNameId || "",
        latitude: place.latitude || "",
        longitude: place.longitude || "",
        region: place.regionName || "",
        regionId: place.regionNameId || "",
        request: place.ip || "",
      },
      { allowNumbers: true, expires: inDays(1) }
    );
    bus.dispatch(EVENTS.locationReady);
  });
};

type OptOutParts = Pick<
  Site,
  "hosts" | "network" | "store" | "visitor" | "worker"
>;
/** Tell Insider about a visitor whom it knows and who opened an opt-out link. */
const reportOptOut = ({
  hosts,
  network,
  store,
  visitor,
  worker,
}: OptOutParts) => {
  const { id } = visitor;
  worker.ask("getPushStorageData", (push) => {
    const token = push.insdrSubsId || store.get(NAMES.pushToken);
    if (!id && !token) {
      return;
    }
    const known: [string, string][] = [["userID", id ?? ""]];
    if (token) {
      known.push(["insdrSubsId", String(token)]);
    }
    network.post(hosts.optOut, { body: joinPairs(known), isRefusal: true });
  });
};

/**
 * Whether the visitor opted out, before or with the link that opened this page.
 * From then on, nothing but the opt-out itself is sent.
 */
export const hasOptedOut = (parts: OptOutParts) => {
  const { network, store } = parts;
  if (network.isClosed) {
    return true;
  }
  const isStored = store.get(NAMES.optOut) !== null;
  const isAsked = new URLSearchParams(location.search).has(NAMES.optOut);
  if (isStored || isAsked) {
    network.close();
  }
  if (isAsked && !isStored) {
    store.set(NAMES.optOut, 1, { expires: inDays(365) });
    reportOptOut(parts);
  }
  return isStored || isAsked;
};

const unknownOrder = () => {
  const [first = 0, second = 0, third = 0] = crypto.getRandomValues(
    new Uint32Array(3)
  );
  const text = [first, second, third].map((part) => part.toString(36)).join("");
  return `ins_unknown_${text.slice(0, 10)}_${nowSeconds()}`;
};
/** Remember the order. Returns true if the visitor sees the same order again. */
export const rememberOrder = ({ rules, store }: Site) => {
  if (!rules("isOnAfterPaymentPage")) {
    return false;
  }
  const order = rules("getOrderId") ?? "";
  const last = store.get(NAMES.lastOrder);
  if (order === last || (order === "" && !isMissing(last))) {
    return true;
  }
  store.set(NAMES.lastOrder, order || unknownOrder(), {
    allowNumbers: true,
    expires: inFuture(30 * MINUTE),
  });
  return false;
};

/** Keep what the visitor bought for ninety days. */
export const rememberPurchase = ({ rules, settings, shop, store }: Site) => {
  if (!rules("isOnAfterPaymentPage") || shop.paid.length === 0) {
    return;
  }
  const bought = shop.paid.map((product) => ({ ...product, time: Date.now() }));
  store.set(NAMES.purchased, [...bought, ...shop.purchased], {
    allowNumbers: true,
    expires: inDays(90),
  });
  if (settings.misc.ppce) {
    store.set(NAMES.paidProducts, bought, {
      allowNumbers: true,
      expires: inFuture(30 * MINUTE),
    });
  }
};

/** Read a text from storage. */
export const storedText = (store: Site["store"], name: string) => {
  const value = store.get(name);
  return isText(value) ? value : "";
};
