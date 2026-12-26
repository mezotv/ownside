import { readStorage } from "@ownside/core/storage";
import { isNumber, isPresent, isText } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import type { PixelConfig, TradeDeskEvent, TradeDeskInit } from "./types.js";

export const pixelVersion = "3.0.0";
const debugKey = "enable-ttd-pixel-debugging";

export const debugRequested = () =>
  new URLSearchParams(location.search).has("upjs_debug") ||
  readStorage("localStorage", debugKey) !== null;

/** Accept a list, or text with commas. */
export const idList = (value: Value) => {
  if (Array.isArray(value)) {
    return value.filter(isPresent).map(String);
  }
  const parts = isText(value)
    ? value
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean)
    : [];
  return parts.length > 0 ? parts : undefined;
};

const isId = (value: Value): value is number | string =>
  isNumber(value)
    ? Number.isFinite(value)
    : isText(value) && value.trim() !== "";
export const accountId = (value: Value) => (isId(value) ? value : undefined);

export const defaultConfig = (): PixelConfig => ({
  advertiserId: undefined,
  dataProcessingOption: null,
  dynamicParams: new Map(),
  enableCookieSyncing: true,
  enableDebug: false,
  eventDataSource: undefined,
  eventDataSourceVersion: "3.0.31",
  ga4MeasurementId: undefined,
  initComplete: false,
  merchantId: undefined,
  pixelIds: undefined,
  referrerUrl: undefined,
  rootUrl: "https://insight.adsrvr.org",
  uidConfig: undefined,
});

interface Target {
  advertiser: number | string | undefined;
  merchant: number | string | undefined;
  pixels: string[] | undefined;
}
export const targetOf = (event: TradeDeskEvent): Target => ({
  advertiser: accountId(event.advertiserId ?? event.adv),
  merchant: accountId(event.merchantId ?? event.merchant_id),
  pixels:
    idList(event.pixelIds ?? event.pixel_ids) ??
    idList(event.pixel_id ?? event.tracker_id ?? event.upixel_id),
});

const account = ({ advertiser, merchant }: Target) => {
  if (advertiser !== undefined) {
    return `adv_${advertiser}`;
  }
  return merchant === undefined ? "nokey" : `merchant_${merchant}`;
};
const keysOf = (target: Target) =>
  target.pixels?.length
    ? target.pixels.map((pixel) => `${account(target)}|${pixel}`)
    : [account(target)];

/** Remember every init, one entry per account and pixel. */
export class ConfigRegistry {
  private readonly entries = new Map<string, PixelConfig>();
  private latest: PixelConfig | undefined;

  get all() {
    return [...new Set(this.entries.values())];
  }
  clear() {
    this.entries.clear();
    this.latest = undefined;
  }
  /** Add an init, or apply it to the entry that it repeats. Returns nothing if it is invalid. */
  configure(options: TradeDeskInit) {
    const target: Target = {
      advertiser: accountId(options.advertiserId),
      merchant: accountId(options.merchantId),
      pixels: idList(options.pixelIds),
    };
    const { advertiser, merchant, pixels } = target;
    const source = options.eventDataSource;
    if (
      (advertiser === undefined && merchant === undefined) ||
      (source !== undefined && source !== "JsSdkGtm")
    ) {
      return;
    }
    const keys = keysOf(target);
    const config =
      keys.map((key) => this.entries.get(key)).find(isPresent) ??
      defaultConfig();
    for (const key of keys) {
      this.entries.set(key, config);
    }
    Object.assign(config, {
      advertiserId: advertiser ?? config.advertiserId,
      dataProcessingOption:
        options.dataProcessingOption ?? config.dataProcessingOption,
      enableCookieSyncing:
        options.enableCookieSyncing ?? config.enableCookieSyncing,
      enableDebug:
        Boolean(options.enableDebug) || config.enableDebug || debugRequested(),
      eventDataSource: source ?? config.eventDataSource,
      eventDataSourceVersion:
        options.eventDataSourceVersion ?? config.eventDataSourceVersion,
      ga4MeasurementId: options.ga4MeasurementId ?? config.ga4MeasurementId,
      merchantId: merchant ?? config.merchantId,
      pixelIds: pixels ?? config.pixelIds,
      referrerUrl: options.referrerUrl ?? config.referrerUrl,
      rootUrl: options.rootUrl ?? config.rootUrl,
      uidConfig: options.uidConfig ?? config.uidConfig,
    } satisfies Partial<PixelConfig>);
    this.latest = config;
    return config;
  }
  /** Find the init that an event belongs to. */
  match(target: Target) {
    const { advertiser, merchant, pixels } = target;
    const exact = keysOf(target)
      .map((key) => this.entries.get(key))
      .find(isPresent);
    if (exact) {
      return exact;
    }
    const { all } = this;
    const hasAccount = advertiser !== undefined || merchant !== undefined;
    const hasPixels = Boolean(pixels?.length);
    if (hasAccount && hasPixels) {
      return;
    }
    if (hasAccount) {
      return all.find(
        ({ advertiserId, merchantId }) =>
          (advertiser !== undefined && advertiserId === advertiser) ||
          (merchant !== undefined && merchantId === merchant)
      );
    }
    if (hasPixels) {
      const partial = all.find(({ pixelIds }) =>
        pixels?.some((pixel) => pixelIds?.includes(pixel))
      );
      return partial ?? (all.length === 1 ? all[0] : undefined);
    }
    return all.length === 1 ? all[0] : this.latest;
  }
}
