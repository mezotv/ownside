import { later } from "@ownside/core/client";
import { fieldsOf, numberOf, parseFields, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Context } from "./context.js";
import { createId } from "./ids.js";
import { createRecord, names } from "./store.js";
import { urlParts, viewportSize } from "./viewport.js";
import type { Visitor } from "./visitor.js";

/** The build of the original script that this package reproduces. */
export const clientVersion = "8c7940a";
const defaultLength = 15 * 60 * 1000;

const withParameters = (address: string, parameters: Fields) => {
  const query = Object.entries(parameters)
    .map(([name, value]) => `${name}=${String(value)}`)
    .join("&");
  return `${address}${address.includes("?") ? "&" : "?"}${query}`;
};

export interface SessionHooks {
  onCreate: (id: string, meta: Fields) => void;
}

/** A visit, which ends after a time without activity. */
export const createSession = (
  { bus, cookies, settings, signal }: Context,
  visitor: Visitor,
  { onCreate }: SessionHooks
) => {
  const record = createRecord(names.session);
  const siteId = settings.getSiteId();
  const length =
    numberOf(settings.get("site.advanced.sessions.sessionLength")) ??
    defaultLength;
  let cancelExpiry: (() => void) | undefined;

  const id = () => textOf(record.get("id")) ?? "";
  const expire = () => {
    record.set("expired", true);
    bus.emit("Session Expired", null);
  };
  const isExpired = () =>
    Boolean(record.get("expired")) ||
    (numberOf(record.get("updatedAt")) ?? 0) + length <=
      settings.getCurrentServerTime();
  const extend = () => {
    cancelExpiry?.();
    record.set("updatedAt", settings.getCurrentServerTime());
    record.set("expired", false);
    cancelExpiry = later(signal, length, expire);
  };
  /** An older visit can leave its source in a cookie for this page. */
  const takeReferral = () => {
    const referral = parseFields(cookies.read(names.referral));
    if (!referral) {
      return {};
    }
    cookies.remove(names.referral);
    return {
      address: referral.parameters
        ? withParameters(location.href, fieldsOf(referral.parameters))
        : undefined,
      referrer: textOf(referral.referrer),
    };
  };
  const create = () => {
    visitor.countVisit();
    const { address, referrer } = takeReferral();
    const now = settings.getCurrentServerTime();
    const created = createId(siteId, now);
    const visit = visitor.getVisitCount();
    const meta = {
      clientVersion,
      ip: settings.get("ip"),
      landingUrl: urlParts(address),
      locale: navigator.language,
      referrer: referrer || document.referrer,
      screen: { viewport: viewportSize() },
      storeIp: settings.get("site.privacy.storeIp"),
      unique: visit === 1,
      userAgent: navigator.userAgent,
      visit,
    };
    record.reset();
    record.set("id", created);
    record.set("siteId", siteId);
    record.set("createdAt", new Date(now).toISOString());
    record.set("visitorId", visitor.getVisitorId());
    record.set("url", location.href);
    extend();
    onCreate(created, meta);
    bus.emit("Session Created", null);
  };

  return {
    clear: () => record.remove(),
    create,
    expire,
    extendExpiration: extend,
    get: (name: string, fallback?: Value) => record.get(name) ?? fallback,
    getClientVersion: () => clientVersion,
    getSessionId: id,
    isExpired,
    /** Continue the stored session when it still fits, or create one. */
    resume() {
      const fits =
        record.get("siteId") === siteId &&
        record.get("visitorId") === visitor.getVisitorId() &&
        !isExpired();
      if (!fits) {
        create();
      }
    },
    set(name: string, value: Value) {
      if (!signal.aborted) {
        record.set(name, value);
      }
    },
    /** Remember that a topic has nothing left to send. */
    settleQueue(topic: string) {
      record.set("queues", { ...fieldsOf(record.get("queues")), [topic]: [] });
    },
    /** Activity keeps the session alive or starts the next one. */
    touch() {
      if (isExpired()) {
        create();
      } else {
        extend();
      }
    },
  };
};
export type Session = ReturnType<typeof createSession>;
