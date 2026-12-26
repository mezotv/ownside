import { randomId } from "@ownside/core/crypto";
import { md5Hex } from "@ownside/core/digests";
import { request } from "@ownside/core/request";
import { readStorage, writeStorage } from "@ownside/core/storage";
import {
  fieldsOf,
  isText,
  parseFields,
  parseValue,
  textOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { findSharedId } from "./cross-domain.js";
import type { ClearbitEvent, EventType } from "./event.js";
import type { ClearbitUser } from "./identity.js";
import { parseQuery, withPrefix } from "./page.js";
import { forgetQueues, startRetryQueue } from "./retry-queue.js";
import type { DeliverySettings } from "./settings.js";
import { cookieDomain, readRawCookie, writeRawCookie } from "./stores.js";

/** The version of clearbit.js that this package follows. */
export const version = "0.0.2";
const queueName = "clearbit";
const area = "localStorage";
const names = {
  amp: "clearbit_amp_id",
  referrer: "cb:context.referrer",
  shared: "cb_xid",
  sharedFrom: "cb_xid_fd",
  sharedSince: "cb_xid_ts",
};
const paths: Record<EventType, string> = {
  alias: "/a",
  group: "/g",
  identify: "/i",
  page: "/p",
  track: "/t",
};

// Pages from a file have no cookies.
const usesCookies = () =>
  !["chrome-extension:", "file:"].includes(location.protocol);
const readRecord = (name: string) => {
  if (usesCookies()) {
    return readRawCookie(name);
  }
  const text = readStorage(area, name) ?? "";
  return textOf(parseValue(text)) ?? text;
};
const writeRecord = (name: string, value: string) => {
  if (!usesCookies()) {
    writeStorage(area, name, JSON.stringify(value));
    return;
  }
  writeRawCookie(name, value, { domain: cookieDomain() });
  if (!readRawCookie(name)) {
    writeRawCookie(name, value, {});
  }
};
export const forgetRecords = () => {
  for (const name of [
    names.referrer,
    names.shared,
    names.sharedFrom,
    names.sharedSince,
  ]) {
    writeStorage(area, name, null);
    if (readRawCookie(name)) {
      writeRawCookie(name, null, { domain: cookieDomain() });
      writeRawCookie(name, null, {});
    }
  }
  forgetQueues(queueName);
};

const adNetworks = new Map([
  ["btid", "dataxu"],
  ["urid", "millennial-media"],
]);
const findAd = (query: string): Fields | undefined => {
  for (const [key, id] of parseQuery(query)) {
    const type = adNetworks.get(key);
    if (type) {
      return { id, type };
    }
  }
};
const readCampaign = (query: string): Fields => {
  const { campaign, ...others } = withPrefix(
    parseQuery(query.replace(/^\?/u, "").replaceAll("?", "&")),
    "utm_"
  );
  return campaign === undefined ? others : { ...others, name: campaign };
};
const addReferrer = (context: Fields) => {
  const { search } = location;
  const ad =
    (search ? findAd(search) : undefined) ??
    parseFields(readRecord(names.referrer) || null);
  if (ad) {
    context.referrer = { ...fieldsOf(context.referrer), ...ad };
    writeRecord(names.referrer, JSON.stringify(ad));
  }
};
const describeContext = (given: Fields) => {
  const context: Fields = { ...given, userAgent: navigator.userAgent };
  context.library ||= { name: "clearbit.js", version };
  const shared = readRecord(names.shared);
  if (shared) {
    const traits = fieldsOf(context.traits);
    context.traits = {
      ...traits,
      crossDomainId: traits.crossDomainId || shared,
    };
  }
  if (location.search) {
    context.campaign ||= readCampaign(location.search);
  }
  addReferrer(context);
  return context;
};
const prepare = (event: ClearbitEvent, user: ClearbitUser) => {
  const body = event.json();
  if (event.type() === "track") {
    delete body.traits;
  }
  if (event.type() === "alias") {
    body.previousId ||= user.id() || user.anonymousId();
  }
  return body;
};

export interface DeliveryContext {
  /** Names of the integrations that the page could use. */
  bundled: () => string[];
  identify: (traits: Fields) => void;
  /** Keep a request in view of flush(). */
  track: (work: Promise<void>) => void;
  user: ClearbitUser;
}

/** Send events to Clearbit until the signal aborts. */
export const startDelivery = (
  signal: AbortSignal,
  {
    addBundledMetadata = false,
    apiHost = "app.clearbit.com/v1",
    apiKey = "",
    crossDomainIdServers = [],
    retryQueue = false,
    unbundledIntegrations = [],
  }: DeliverySettings,
  { bundled, identify, track, user }: DeliveryContext
) => {
  const post = async (url: string, message: Fields) => {
    const { status } = await request({
      body: JSON.stringify(message),
      headers: { "Content-Type": "text/plain" },
      signal,
      url,
    });
    return status !== 0;
  };
  const observed = async (url: string, message: Fields) => {
    const sent = post(url, message);
    const finish = async () => {
      await sent;
    };
    track(finish());
    return await sent;
  };
  const queue = retryQueue
    ? startRetryQueue(signal, queueName, ({ msg, url }) =>
        observed(isText(url) ? url : "", {
          ...fieldsOf(msg),
          sentAt: new Date(),
        })
      )
    : undefined;

  const findId = async () => {
    const found = await findSharedId(crossDomainIdServers, apiKey, signal);
    if (!found || signal.aborted) {
      return;
    }
    writeRecord(names.shared, found.id);
    writeRecord(names.sharedFrom, found.domain);
    writeRecord(names.sharedSince, String(Date.now()));
    identify({ crossDomainId: found.id });
  };
  if (crossDomainIdServers.length && !readRecord(names.shared)) {
    findId();
  }

  return (event: ClearbitEvent) => {
    const body = prepare(event, user);
    const context = describeContext(fieldsOf(body.context));
    const message: Fields = {
      ...body,
      anonymousId: user.anonymousId(),
      context,
      sentAt: new Date(),
      userId: body.userId || user.id(),
      writeKey: apiKey,
    };
    if (addBundledMetadata) {
      message._metadata = {
        bundled: bundled(),
        unbundled: unbundledIntegrations,
      };
    }
    message.messageId = `cb-${md5Hex(JSON.stringify(message) + randomId())}`;
    const amp = readRecord(names.amp);
    if (amp) {
      context.amp = { id: amp };
    }
    const url = `https://${apiHost}${paths[event.type()]}`;
    if (queue) {
      queue.add({
        headers: { "Content-Type": "text/plain" },
        msg: message,
        url,
      });
    } else {
      observed(url, message);
    }
  };
};
