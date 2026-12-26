import { quietly } from "@ownside/core/async";
import { fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { isInAddress, pageLocation, pageParameter } from "./addresses.js";
import { HOUR, inDays, inFuture, nowSeconds, SECOND } from "./clock.js";
import { openDatabase, PUSH_DATABASE } from "./database.js";
import { LOG } from "./logs.js";
import type { Logs } from "./logs.js";
import { NAMES, PUSH_PREFIX } from "./names.js";
import type { Site } from "./site.js";
import { decodeText } from "./text.js";

const clicks = "notificationClick";
/** Insider does not report clicks from before 1 October 2024. */
const firstClick = 1_727_740_800_000;
const longestSeconds = 1e12;

const toMilliseconds = (time: number) =>
  time < longestSeconds ? time * SECOND : time;
/** A click counts while its goal lasts. Older workers did not store how long that is. */
const isOpen = ({ notification, processed, time }: Fields) => {
  const clicked = toMilliseconds(Number(time) || 0);
  const { gd: hours } = fieldsOf(notification);
  return (
    !processed &&
    clicked > firstClick &&
    (hours === undefined || clicked + Number(hours) * HOUR > Date.now())
  );
};
/** The address of the page without its "www." */
const plainAddress = () => encodeURI(pageLocation()).replace(/www./u, "");

/** The time in which an order counts for a push. */
const goalOf = async (id: string, signal: AbortSignal) => {
  const database = await openDatabase(PUSH_DATABASE, signal);
  const found = await quietly(database?.all(clicks) ?? Promise.resolve([]));
  database?.close();
  const goal = (found ?? [])
    .map(({ notification }) => fieldsOf(notification))
    .findLast(({ webPushId }) => webPushId === id);
  return goal?.gd === undefined
    ? { hours: 0.5, type: "session" }
    : {
        hours: Number(goal.gd),
        type: goal.gt === 1 ? "duration" : "session",
      };
};

/** Credit visits and orders to the push notifications that brought the visitor. */
export const createPushClicks = (site: Site, logs: Logs) => {
  const { device, flow, hosts, session, settings, signal, store, worker } =
    site;
  const isNative = settings.webPush.nativeOptInIsActive;
  const browser = () => ({ browser: device.name, isMobile: device.isMobile });

  const logVisit = (id: string, more: Fields) =>
    logs.send(
      LOG.push,
      {
        campId: id,
        logType: "click-with-session",
        sessionId: session.id,
        type: "webPush",
        ...more,
      },
      { url: hosts.pushLogs }
    );
  const rememberClick = async (id: string) => {
    const { hours, type } = await goalOf(id, signal);
    if (signal.aborted) {
      return;
    }
    const name = PUSH_PREFIX + id;
    const joined = nowSeconds();
    const ends = inFuture((hours || 1) * HOUR);
    store.update(
      name,
      { goTp: type, joDa: joined, salesLogDuration: ends / SECOND },
      ends
    );
    store.update(NAMES.lastPush, { webPushId: id }, inDays(90));
    if (!isNative && !fieldsOf(store.get(name)).processed) {
      logVisit(id, { timestamp: joined, userId: site.visitor.id });
      store.update(name, { processed: true }, ends);
    }
  };
  const logClick = async (address: Fields) => {
    const id = decodeText(String(address.id));
    if (!id || id === "test") {
      return;
    }
    const isJourney = isInAddress("journeyId");
    if (!isJourney) {
      // A push that Insider sent to one visitor needs the campaign's own code.
      if (store.get(PUSH_PREFIX + id)) {
        return;
      }
      await rememberClick(id);
    }
    if (signal.aborted) {
      return;
    }
    worker.tell("delete:webPushRedirectorId");
    logs.send(LOG.push, {
      ...browser(),
      campId: id,
      logType: "camp-join",
      primaryAction: address.primary,
      referer: plainAddress(),
      secondaryAction: address.secondary,
      table: "webPushLogs",
      type: "webPush",
      userId: site.visitor.earlier,
    });
  };
  return {
    /** Log the click on a push that opened this page. */
    remember() {
      if (flow.analyticsOnly) {
        return;
      }
      worker.askText("get:webPushRedirectorId", (stored) => {
        if (isInAddress("webPushId")) {
          void quietly(
            logClick({
              id: pageParameter("webPushId"),
              primary: isInAddress("insider-primary-action"),
              secondary: isInAddress("insider-secondary-action"),
            })
          );
          return;
        }
        const [id = "", button] = stored.split("|");
        void quietly(
          logClick({
            id,
            primary: button === "primary",
            secondary: button === "secondary",
          })
        );
      });
    },
    /** Tell the service worker about the visitor, and log the clicks that it stored. */
    async report() {
      const database = await openDatabase(PUSH_DATABASE, signal);
      if (!database) {
        return;
      }
      for (const [key, value] of Object.entries({
        language: site.rules("getLang"),
        partnerName: settings.partner.pName,
        userId: site.visitor.id,
        version: 32,
      })) {
        void quietly(database.put("options", { key, value }));
      }
      const found = await quietly(database.all(clicks));
      for (const click of signal.aborted ? [] : (found ?? []).filter(isOpen)) {
        const { userId, webPushId } = fieldsOf(click.notification);
        logVisit(String(webPushId), { timestamp: click.time, userId });
        void quietly(database.put(clicks, { ...click, processed: true }));
      }
      database.close();
    },
    /** Credit an order to the push that the visitor clicked last. */
    sell() {
      const { webPushId: id } = fieldsOf(store.get(NAMES.lastPush));
      if (flow.analyticsOnly || !id) {
        return;
      }
      const push = fieldsOf(store.get(PUSH_PREFIX + String(id)));
      const ends = Number(push.salesLogDuration) * SECOND;
      if (push.joDa && ends && Date.now() <= ends) {
        logs.send(LOG.pushSales, {
          ...browser(),
          campId: String(id),
          durationType: push.goTp ?? "session",
          logType: "sales-from-click",
          otherProperties: { ...logs.sale(), ...logs.price() },
          table: "webPushSalesLogs",
          type: "webPush",
        });
      }
    },
  };
};
export type PushClicks = ReturnType<typeof createPushClicks>;
