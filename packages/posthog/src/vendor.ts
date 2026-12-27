import type { Cart } from "@ownside/events";
import {
  campaignOf,
  campaignTags,
  cleanAddress,
  safeTag,
} from "@ownside/events/addresses";
import { defineVendor, expectConfig } from "@ownside/events/vendor";
import type { Past, VitalSource } from "@ownside/events/vendor";

import { PostHog } from "./client.js";
import type { CaptureOptions } from "./host.js";
import type { CaptureResult, InitOptions } from "./options.js";
import { isRecord, isText } from "./values.js";
import type { Properties, Value } from "./values.js";

interface PostHogCommand {
  event: string;
  payload: Properties;
}
export interface PostHogVendorOptions {
  /** Project token, for example "phc_...". */
  token: string;
  /** Your own ingestion host. It needs https. */
  apiHost?: string | undefined;
}

const adIds = new Set([
  "ScCid",
  "SsCid",
  "_kx",
  "bfcid",
  "dclid",
  "epik",
  "fbc",
  "fbclid",
  "fbp",
  "gad_source",
  "gbraid",
  "gclid",
  "gclsrc",
  "igshid",
  "irclid",
  "li_fat_id",
  "mc_cid",
  "msclkid",
  "oppref",
  "qclid",
  "rdt_cid",
  "sccid",
  "sscid",
  "ttclid",
  "twclid",
  "wbraid",
]);
/** PostHog repeats the first and the session's values under these prefixes. */
const plainName = (name: string) =>
  name.replace(/^\$?(?:initial_|session_entry_)?/u, "");
const isAdId = (name: string) => adIds.has(plainName(name));
const isTag = (name: string) =>
  campaignTags.some((tag) => tag === plainName(name));

/** Drop ad IDs at every depth, and pass each text through `change`. */
const withoutAdIds = (
  value: Value,
  change: (text: string, name: string) => Value = (text) => text,
  name = ""
): Value => {
  if (isText(value)) {
    return change(value, name);
  }
  if (Array.isArray(value)) {
    return value.map((item) => withoutAdIds(item, change, name));
  }
  return isRecord(value)
    ? Object.fromEntries(
        Object.entries(value)
          .filter(([key]) => !isAdId(key))
          .map(([key, inner]) => [key, withoutAdIds(inner, change, key)])
      )
    : value;
};
/** Shorten an address and check a campaign tag. */
const cleanText = (text: string, name: string) => {
  if (isTag(name)) {
    return safeTag(text);
  }
  return text.includes("//") ? cleanAddress(text) : text;
};
/** PostHog's own properties start with "$". Declared fields keep their texts. */
const cleanOwn = (values: Properties): Properties =>
  Object.fromEntries(
    Object.entries(values)
      .filter(([name]) => !isAdId(name))
      .map(([name, value]) => [
        name,
        name.startsWith("$") && isText(value)
          ? cleanText(value, name)
          : withoutAdIds(value),
      ])
  );
/** The last gate, because PostHog also repeats what an earlier setup stored. */
const cleanEvent = (sent: CaptureResult): CaptureResult => ({
  ...sent,
  properties: cleanOwn(sent.properties),
  ...(sent.$set && { $set: cleanOwn(sent.$set) }),
  ...(sent.$set_once && { $set_once: cleanOwn(sent.$set_once) }),
});

const storedAds = new Set([
  "$fbp_persistence",
  "$fbc_persistence",
  "$initial_campaign_params",
]);
const storedAddresses = new Set([
  "$initial_person_info",
  "$initial_referrer_info",
  "$client_session_props",
  "$stored_person_properties",
  "$referrer",
  ...campaignTags,
]);
/** Remove what an earlier PostHog setup stored and this one may not send. */
const cleanStored = (value: Value, name: string): Value => {
  if (storedAds.has(name) || isAdId(name)) {
    return undefined;
  }
  return storedAddresses.has(name)
    ? withoutAdIds(value, cleanText, name)
    : withoutAdIds(value);
};

/** Only declared events and page views leave. The project cannot turn on more. */
const quiet: InitOptions = {
  advanced_disable_flags: true,
  autocapture: false,
  before_send: cleanEvent,
  capture_dead_clicks: false,
  capture_exceptions: false,
  capture_heatmaps: false,
  capture_pageleave: false,
  capture_pageview: false,
  capture_performance: false,
  clean_address: cleanAddress,
  disableDeviceModel: true,
  disable_capture_url_hashes: true,
  disable_conversations: true,
  disable_product_tours: true,
  disable_scroll_properties: true,
  disable_session_recording: true,
  disable_surveys: true,
  rageclick: false,
  save_campaign_params: false,
};

const isHttps = (address: string) =>
  URL.canParse(address) && new URL(address).protocol === "https:";
const placeOf = ({ page }: Past) => {
  const { host, pathname } = new URL(page);
  return {
    $current_url: cleanAddress(page),
    $host: host,
    $pathname: pathname,
  };
};
const cart = <Data extends Cart>({ items, ...data }: Data) => ({
  ...data,
  items: items.map((item) => ({ ...item })),
});

/** Send events to a PostHog project. Its own automatic capture stays off. */
export const posthog = ({ apiHost, token }: PostHogVendorOptions) => {
  /** Decide before init, because a stored choice would otherwise apply first. */
  const open = (consent: boolean, vitals?: VitalSource) => {
    const client = new PostHog({ consent });
    client.consent(consent);
    client.init(token, {
      ...quiet,
      ...(vitals?.enabled && {
        capture_performance: {
          measureVitals: vitals.measure,
          web_vitals: true,
          web_vitals_attribution: false,
        },
      }),
      ...(apiHost !== undefined && { api_host: apiHost }),
    });
    return client;
  };
  return defineVendor<PostHogCommand, "posthog", "measurement">({
    account: `posthog:${token?.trim()}`,
    custom: (event, payload) => ({ event, payload }),
    forget() {
      const client = open(false);
      client.consent(false);
      client.dispose();
    },
    map: {
      add_to_cart: (data) => ({ event: "add_to_cart", payload: cart(data) }),
      begin_checkout: (data) => ({
        event: "begin_checkout",
        payload: cart(data),
      }),
      generate_lead: (data) => ({
        event: "generate_lead",
        payload: { ...data },
      }),
      purchase: (data) => ({ event: "purchase", payload: cart(data) }),
      sign_up: (data) => ({ event: "sign_up", payload: { ...data } }),
    },
    name: "posthog",
    problem:
      expectConfig(
        token?.trim().length > 0,
        "token",
        "PostHog needs a project token."
      ) ??
      expectConfig(
        apiHost === undefined || isHttps(apiHost),
        "apiHost",
        "PostHog needs an https apiHost."
      ),
    purpose: "measurement",
    // The client takes 100 in one burst, counted across pages.
    queueLimit: 50,
    reserves: (kind, name) =>
      kind === "field" &&
      (["distinct_id", "event_id", "token"].includes(name) || isAdId(name)),
    start(_grants, _rejected, vitals) {
      const client = open(true, vitals);
      client.rewriteStored(cleanStored);
      /** The campaign before this visit, for an event from a page without one. */
      const stored: Properties = Object.fromEntries(
        campaignTags.map((name) => [
          name,
          client.getSessionProperty(name) ?? null,
        ])
      );
      /** PostHog's own campaign capture also reads ad cookies, so pass only the UTM tags. */
      const follow = () => {
        const tags = campaignOf(location.href);
        if (tags) {
          client.register_for_session(tags);
        }
      };
      const capture = (
        event: string,
        properties?: Properties,
        options?: CaptureOptions
      ) => {
        // With options but without this key, an event skips the queue. The browser
        // then cancels it when the page closes.
        const queued = { _batchKey: "events", ...options };
        if (!client.capture(event, properties, queued)) {
          throw new Error(
            "PostHog dropped this event. It takes no events from automated browsers, and 100 events in one burst."
          );
        }
      };
      return {
        dispose: () => client.dispose(),
        page(reason) {
          if (reason === "restore") {
            return false;
          }
          follow();
          capture("$pageview");
          return true;
        },
        refuse: () => client.consent(false),
        rum({ name, data }) {
          if (name !== "web_vitals") {
            capture(name === "page_leave" ? "$pageleave" : name, data);
          }
        },
        send({ event, payload }, id, past) {
          follow();
          if (!past) {
            capture(event, { ...payload, event_id: id }, { uuid: id });
            return;
          }
          const campaign =
            past.campaignPage === undefined
              ? undefined
              : campaignOf(past.campaignPage);
          capture(
            event,
            {
              ...payload,
              ...(campaign ?? stored),
              ...placeOf(past),
              event_id: id,
            },
            { timestamp: new Date(past.time), uuid: id }
          );
        },
      };
    },
  });
};
