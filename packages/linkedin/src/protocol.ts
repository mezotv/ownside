export type PartnerId = string | number;

export interface Partners {
  _bizo_data_partner_id?: PartnerId;
  _bizo_data_partner_ids?: PartnerId[];
  _linkedin_data_partner_id?: PartnerId;
  _linkedin_data_partner_ids?: PartnerId[];
  _linkedin_event_id?: string;
}

const numericId = /^\d+$/u;

export const partnerIds = (source: Partners) => {
  const ids = new Map<string, PartnerId>();
  const append = (id: PartnerId) => {
    if (numericId.test(String(id)) && !ids.has(String(id))) {
      ids.set(String(id), id);
    }
  };
  const group = (id?: PartnerId, list?: PartnerId[]) => {
    if (id !== undefined) {
      append(id);
    }
    for (const item of list ?? []) {
      append(item);
    }
  };
  group(source._bizo_data_partner_id, source._bizo_data_partner_ids);
  group(source._linkedin_data_partner_id, source._linkedin_data_partner_ids);
  return [...ids.values()];
};

const conversionTypes = [
  "AD_CLICK",
  "AD_VIEW",
  "ADD_BILLING_INFO",
  "ADD_TO_CART",
  "ADD_TO_LIST",
  "BOOK_APPOINTMENT",
  "COMPLETE_SIGNUP",
  "CONTACT",
  "DONATE",
  "DOWNLOAD",
  "INSTALL",
  "JOB_APPLY",
  "KEY_PAGE_VIEW",
  "LEAD",
  "LOGIN",
  "OTHER",
  "OUTBOUND_CLICK",
  "PHONE_CALL",
  "PURCHASE",
  "REQUEST_QUOTE",
  "SAVE",
  "SCHEDULE",
  "SEARCH",
  "SHARE",
  "SIGN_UP",
  "START_CHECKOUT",
  "START_TRIAL",
  "SUBMIT_APPLICATION",
  "SUBSCRIBE",
  "VIEW_CONTENT",
  "VIEW_VIDEO",
] as const;

export type ConversionType = (typeof conversionTypes)[number];

export interface TrackOptions {
  conversion_currency?: string;
  conversion_id?: PartnerId;
  conversion_type?: ConversionType;
  conversion_url?: string;
  conversion_value?: number | string;
  order_id?: string | number;
  tmsource?: string;
  event_id?: string;
  commandCallback?: (success: boolean) => void;
}

export interface Conversion {
  conversionId: PartnerId;
  conversionCurrency?: string;
  conversionType?: ConversionType;
  conversionUrl?: string;
  conversionValue?: number | string;
  orderId?: string | number;
  tmSource?: string;
  eventId?: string;
  commandCallback?: (success: boolean) => void;
}

export interface Page {
  pageLoadId: string;
  liFatId: string;
  liGiant: string;
  ids: () => PartnerId[];
  userHash: () => string | null;
}

const fields = [
  ["conversion_currency", "cur"],
  ["conversion_id", "conversionId"],
  ["conversion_type", "type"],
  ["conversion_url", "url"],
  ["conversion_value", "val"],
  ["order_id", "oid"],
  ["tmsource", "tm"],
  ["event_id", "eventId"],
] as const;

export const mapConversion = (input: Conversion): TrackOptions => {
  const event: TrackOptions = { conversion_id: input.conversionId };
  if (input.conversionCurrency) {
    event.conversion_currency = input.conversionCurrency;
  }
  if (input.conversionType) {
    event.conversion_type = input.conversionType;
  }
  if (input.conversionUrl) {
    event.conversion_url = input.conversionUrl;
  }
  if (input.conversionValue) {
    event.conversion_value = input.conversionValue;
  }
  if (input.orderId) {
    event.order_id = input.orderId;
  }
  if (input.tmSource) {
    event.tmsource = input.tmSource;
  }
  if (input.eventId) {
    event.event_id = input.eventId;
  }
  if (input.commandCallback) {
    event.commandCallback = input.commandCallback;
  }
  return event;
};

// Explicit conversion URLs are unbounded. Never split an encoded character or query pair.
const pageUrlLimit = 4046;
const pageUrl = (url: string) => {
  const encoded = encodeURIComponent(url);
  if (encoded.length <= pageUrlLimit) {
    return encoded;
  }
  const index = url.indexOf("?");
  const path = index === -1 ? url : url.slice(0, index);
  let result = encodeURIComponent(path);
  if (result.length > pageUrlLimit) {
    result = "";
    for (const point of path) {
      const next = encodeURIComponent(point);
      if (result.length + next.length > pageUrlLimit) {
        break;
      }
      result += next;
    }
    return result;
  }
  let delimiter = "%3F";
  for (const pair of url.slice(index + 1).split("&")) {
    const candidate = result + delimiter + encodeURIComponent(pair);
    if (candidate.length > pageUrlLimit) {
      break;
    }
    result = candidate;
    delimiter = "%26";
  }
  return result;
};

export const endpoint = "https://px.ads.linkedin.com";

export const collectUrl = (
  page: Page,
  url: string,
  event: TrackOptions,
  globalEventId?: string
) => {
  const parameters = [
    "v=2",
    "fmt=js",
    `pid=${encodeURIComponent(page.ids().join(","))}`,
    `time=${Date.now()}`,
  ];
  if (page.liFatId) {
    parameters.push(`li_fat_id=${encodeURIComponent(page.liFatId)}`);
  }
  if (page.liGiant) {
    parameters.push(`li_giant=${encodeURIComponent(page.liGiant)}`);
  }
  parameters.push(`pageLoadId=${encodeURIComponent(page.pageLoadId)}`);
  for (const [key, name] of fields) {
    const value = event[key];
    if (
      !value ||
      !["[object Number]", "[object String]"].includes(
        Object.prototype.toString.call(value)
      )
    ) {
      continue;
    }
    if (
      key === "conversion_type" &&
      !conversionTypes.some((type) => type === value)
    ) {
      continue;
    }
    parameters.push(`${name}=${encodeURIComponent(value)}`);
  }
  if (!event.conversion_url) {
    parameters.push(`url=${pageUrl(url)}`);
  }
  if (globalEventId && event.conversion_id === undefined) {
    parameters.push(`eventId=${encodeURIComponent(globalEventId)}`);
  }
  return `${endpoint}/collect?${parameters.join("&")}`;
};
