import { pause, quietly } from "@ownside/core/async";
import { later, pendingWork } from "@ownside/core/client";
import { hiddenFrame } from "@ownside/core/frames";
import { request } from "@ownside/core/request";
import {
  fieldsOf,
  isFields,
  isText,
  listOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { pageAddress } from "./address.js";
import {
  ConfigRegistry,
  defaultConfig,
  idList,
  pixelVersion,
  targetOf,
} from "./configs.js";
import { PrivacySignals } from "./consent.js";
import {
  completeEvent,
  dynamicParameter,
  fallbackParameters,
} from "./parameters.js";
import type {
  EventMethod,
  PixelConfig,
  TradeDeskEvent,
  TradeDeskInit,
  UidConfig,
} from "./types.js";
import { isSecureAddress } from "./uid-identity.js";
import { UidSession } from "./uid-session.js";

interface PendingEvent {
  config: PixelConfig | undefined;
  method: EventMethod;
  params: TradeDeskEvent;
  sent?: () => void;
}

const frameTimeout = 2000;
const matchTimeout = 5000;
const platform = /^https:\/\/(?:[\w-]+\.)+adsrvr\.(?:cn|org)$/u;

/** Accept the UID settings that an advertiser saved at The Trade Desk. */
const readUidConfig = (message: Fields): UidConfig | undefined => {
  const { serverPublicKey, subscriptionId, type } = message;
  if (!isText(serverPublicKey) || !isText(subscriptionId)) {
    return;
  }
  const config: UidConfig = {
    detectDynamicNodes: message.detectDynamicNodes === true,
    serverPublicKey,
    subscriptionId,
    type: type === "EUID" ? "EUID" : "UID2",
  };
  const event = message.detectionEventType;
  if (
    event === "click" ||
    event === "onclick" ||
    event === "onsubmit" ||
    event === "submit"
  ) {
    config.detectionEventType = event;
  }
  if (Array.isArray(message.cssSelectors)) {
    config.cssSelectors = message.cssSelectors.filter(isText);
  }
  const subject = message.detectionSubject;
  if (Array.isArray(subject) || isText(subject)) {
    config.detectionSubject = idList(subject) ?? [];
  }
  if (isText(message.baseUrl) && isSecureAddress(message.baseUrl)) {
    config.baseUrl = message.baseUrl;
  }
  return config;
};

/** The pixel while consent is granted. Aborting the signal stops all of it. */
export class PixelSession {
  readonly configs = new ConfigRegistry();
  readonly uid: UidSession;
  private readonly frames = new Map<string, AbortController>();
  private pending: PendingEvent[] = [];
  private readonly privacy: PrivacySignals;
  private readonly signal: AbortSignal;
  private readonly work = pendingWork();

  constructor(signal: AbortSignal, exposeUid: boolean) {
    this.signal = signal;
    this.privacy = new PrivacySignals(signal);
    this.uid = new UidSession(signal, exposeUid);
    window.addEventListener(
      "message",
      ({ data, origin }) => {
        if (platform.test(origin)) {
          this.receive(data);
        }
      },
      { signal }
    );
  }

  /** Follow the settings that The Trade Desk's frame sends for an account. */
  private receive(data: string) {
    const message = parseFields(data);
    if (message?.type === "UID2" || message?.type === "EUID") {
      const config = this.configs.all.find(
        ({ advertiserId, pixelIds }) =>
          advertiserId === message.advertiserId &&
          (!message.pixelId || pixelIds?.includes(String(message.pixelId)))
      );
      const settings = readUidConfig(message);
      if (config && settings) {
        config.uidConfig ??= settings;
        this.uid.claim(config);
      }
    } else if (message?.type === "DynamicParams" && isText(message.pixelId)) {
      const params = listOf(message.params)
        .filter(isFields)
        .map(dynamicParameter);
      for (const { dynamicParams, pixelIds } of this.configs.all) {
        if (pixelIds?.includes(message.pixelId)) {
          dynamicParams.set(message.pixelId, params);
        }
      }
    }
  }

  private async open(id: string, title: string, url: string) {
    this.frames.get(id)?.abort();
    if (document.readyState === "complete") {
      // Several accounts can start in one task, and each needs its frame.
      await pause(this.signal, 0);
    } else {
      const { promise, resolve } = Promise.withResolvers<null>();
      window.addEventListener("load", () => resolve(null), {
        once: true,
        signal: this.signal,
      });
      await promise;
    }
    const controller = new AbortController();
    this.frames.set(id, controller);
    const signal = AbortSignal.any([this.signal, controller.signal]);
    await hiddenFrame(signal, { attributes: { id, title }, url });
  }
  private async match(config: PixelConfig) {
    const params = new URLSearchParams();
    if (config.merchantId === undefined) {
      params.set("advertiser_id", String(config.advertiserId));
    } else {
      params.set("merchant_id", String(config.merchantId));
    }
    params.set("cookie_sync", config.enableCookieSyncing ? "1" : "0");
    params.set("upv", pixelVersion);
    const { dataProcessingOption: limits, pixelIds, referrerUrl } = config;
    if (limits) {
      params.set("dpop", String(limits.policies));
      params.set("dpor", String(limits.region));
    }
    if (pixelIds) {
      params.set("upid", pixelIds.join(","));
    }
    if (config.uidConfig) {
      params.set("uidc_present", "1");
      this.uid.claim(config);
    }
    for (const [name, value] of this.privacy.read()) {
      params.set(name, value);
    }
    if (config.enableDebug) {
      params.set("debug", "1");
    }
    params.set("ref", referrerUrl ?? pageAddress());
    const id = ["universal_pixel", ...(pixelIds ?? [])].join("_");
    const url = `${config.rootUrl}/track/cei?${params}`;
    await quietly(
      Promise.race([
        this.open(id, "TTD Universal Pixel", url),
        pause(this.signal, frameTimeout),
      ])
    );
    config.initComplete = true;
    if (!this.signal.aborted) {
      this.release();
    }
  }

  /** Add an account. Its events wait until The Trade Desk has matched the visitor. */
  init(options: TradeDeskInit) {
    const config = this.configs.configure(options);
    if (config) {
      this.work.track(this.match(config));
    }
    return config;
  }
  /** Send an event as soon as its account is ready. */
  run(method: EventMethod, params: TradeDeskEvent, sent?: () => void) {
    const config = this.configs.match(targetOf(params));
    const entry: PendingEvent = { config, method, params };
    if (sent) {
      entry.sent = sent;
    }
    if (config?.initComplete) {
      this.fire(entry, config);
      return;
    }
    this.pending.push(entry);
    later(this.signal, matchTimeout, () => {
      if (!entry.config && this.pending.includes(entry)) {
        this.pending = this.pending.filter((other) => other !== entry);
        this.fire(entry, defaultConfig());
      }
    });
  }
  private release() {
    const waiting = this.pending;
    this.pending = [];
    for (const entry of waiting) {
      entry.config ??= this.configs.match(targetOf(entry.params));
      if (entry.config?.initComplete) {
        this.fire(entry, entry.config);
      } else {
        this.pending.push(entry);
      }
    }
  }
  private fire({ method, params, sent }: PendingEvent, config: PixelConfig) {
    if (method === "optout") {
      this.send({ ...params, isoptout: "1" }, config, false);
    } else {
      this.send(params, config);
    }
    sent?.();
  }

  /** Send an event with a known configuration, without waiting. */
  send(params: TradeDeskEvent, config: PixelConfig, withSignals = true) {
    const given = params.privacy_settings ?? [];
    const { fields, settings } = withSignals
      ? this.privacy.apply(given)
      : { fields: {}, settings: given };
    const event = completeEvent({ ...params, ...fields }, config, pageAddress);
    if (config.uidConfig) {
      const pixels = idList(event.pixel_ids) ?? [];
      Object.assign(event, this.uid.read({ adv: String(event.adv), pixels }));
    }
    this.work.track(
      this.deliver({ ...event, privacy_settings: settings }, config)
    );
  }
  private async deliver(event: Fields, config: PixelConfig) {
    const source = config.eventDataSource ?? "JsSdk";
    const debug = config.enableDebug || event.debug ? { debug: "1" } : {};
    const { status } = await request({
      body: JSON.stringify({ data: [event], ...debug }),
      credentials: true,
      headers: {
        "Content-type": "application/json",
        eventDataSource: source,
        eventDataSourceVersion: config.eventDataSourceVersion,
      },
      signal: this.signal,
      url: `${config.rootUrl}/track/realtimeconversion`,
    });
    if (status !== 0 || this.signal.aborted) {
      return;
    }
    // A content security policy can block requests and still allow frames.
    const params = fallbackParameters(event);
    params.set("eds", `${source}Get`);
    params.set("edsv", config.eventDataSourceVersion);
    params.set("rt_fallback", "1");
    params.set("rt_fbErr", "Request never hit server. Possible CSP violation.");
    const pixels = idList(event.pixel_ids) ?? [];
    await this.open(
      `universal_pixel_realtime_fallback_${pixels.join("_")}`,
      "TTD Universal Pixel Realtime Fallback",
      `${config.rootUrl}/track/rt?${params}`
    );
  }

  clear() {
    this.pending = [];
    this.configs.clear();
  }
  async flush() {
    await this.work.settled();
    // The end of an init releases the events that waited for it.
    await this.work.settled();
  }
}

/** Accept a queue entry's parameters. */
export const eventOf = (params: Fields | undefined): TradeDeskEvent => {
  const { privacy_settings: settings, ...event } = fieldsOf(params);
  // SAFETY: Every documented field is read through a guard before it is used.
  return {
    ...event,
    privacy_settings: listOf(settings).filter(isFields),
  } as TradeDeskEvent;
};
export const methodOf = (name: string): EventMethod | undefined => {
  const method = textOf(name);
  return method === "event" || method === "optout" ? method : undefined;
};
