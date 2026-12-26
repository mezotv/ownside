import type { Fields } from "@ownside/core/values";
import { isFields, isText, textOf } from "@ownside/core/values";

import { createCallbacks } from "./callbacks.js";
import {
  encodeIdentity,
  externalData,
  isMeaningful,
  lowerNames,
  plain,
  shorten,
  without,
} from "./encode.js";
import type { IdentityPair } from "./encode.js";
import { digestsOf, hashedPairs, isEmail, isMd5 } from "./identity.js";
import type { Network } from "./network.js";
import type { PageState } from "./page.js";
import { findProduct, productsOf } from "./products.js";
import type {
  AdrollSettings,
  DynamicCallback,
  IdentityAttributes,
  TrackCallback,
} from "./types.js";
import type { Visitor } from "./visitor.js";
import { cookiesWork } from "./visitor.js";

const productEvents = new Set([
  "addToCart",
  "cartView",
  "productListView",
  "productView",
  "purchase",
]);
const longestAddress = 2000;

/** Search words, which old search engines still passed on. */
const keywords = () => {
  try {
    const { host, search } = new URL(document.referrer);
    const words = /[?&]q=(?<words>[^&]*)/u.exec(search)?.groups?.words ?? "";
    return host.includes("www.google.") || host.includes("bing.com")
      ? words.slice(0, 300)
      : "";
  } catch {
    return "";
  }
};

const emailPairs = (attributes: Fields) => {
  const email = textOf(attributes.adroll_email)?.trim();
  if (!email || !isMeaningful(email)) {
    return [];
  }
  if (isMd5(email.toLowerCase())) {
    return [`hashed_email=${email.toLowerCase()}`];
  }
  if (!isEmail(email)) {
    return ["data_error=email", "data_error_message=invalid_format"];
  }
  const digests = digestsOf(email);
  return [
    ...digests
      .filter(([name]) => name !== "sha256_email")
      .map((pair) => pair.join("=")),
    `epq=${encodeIdentity(digests)}`,
  ];
};
const productPairs = (name: string, value: Fields[string]) =>
  (Array.isArray(value) ? value : [value])
    .filter(Boolean)
    .map((item) => `${name}=${shorten(plain(item).toLowerCase(), true)}`);
const identityPath = (shared: boolean) => (shared ? "/id" : "/idp");

export interface TrackerOptions {
  advertiserId: string;
  network: Network;
  pixelId: string;
  settings: AdrollSettings;
  startedAt: number;
  state: PageState;
  visitor: Visitor;
}
export const createTracker = ({
  advertiserId,
  network,
  pixelId,
  settings,
  startedAt,
  state,
  visitor,
}: TrackerOptions) => {
  const { globals } = state;
  const account = `${advertiserId}/${pixelId}`;
  const names = new Set<string | undefined>();
  const cookieCallbacks = createCallbacks<[id: string]>(names);
  const dynamicCallbacks = createCallbacks<Parameters<DynamicCallback>>(names);
  const identifyCallbacks =
    createCallbacks<[IdentityAttributes, string | undefined]>(names);
  const trackCallbacks = createCallbacks<Parameters<TrackCallback>>(names);
  const isShim = () => globals.__adroll_v1_to_v2_shim === true;
  const version = () => globals.adroll_version ?? "2.0";
  const customData = () =>
    globals.adroll_custom_data && lowerNames(globals.adroll_custom_data);

  /** The order value of an event, or of the page. */
  const conversion = (attributes: Fields | null) => {
    const value = attributes?.conv_value ?? attributes?.conversion_value;
    const currency = attributes?.adroll_currency ?? attributes?.currency;
    if (value !== undefined || currency !== undefined) {
      return { currency, value };
    }
    if (globals.adroll_conversion_value) {
      return {
        currency: globals.adroll_currency,
        value: String(globals.adroll_conversion_value),
      };
    }
    const dollars = globals.adroll_conversion_value_in_dollars;
    return dollars
      ? { currency: "USC", value: String(Math.trunc(Number(dollars) * 100)) }
      : undefined;
  };
  const conversionPairs = (
    attributes: Fields | null,
    encode: (text: string) => string
  ) => {
    const found = conversion(attributes);
    return [
      ...(found?.value ? [`conv_value=${encode(plain(found.value))}`] : []),
      ...(found?.currency
        ? [`adroll_currency=${encode(plain(found.currency))}`]
        : []),
    ];
  };
  const external = (attributes: Fields | null) => {
    if (isShim()) {
      const custom = Object.entries(customData() ?? {});
      return externalData({
        ...attributes,
        ...Object.fromEntries(custom),
      });
    }
    return attributes ? externalData(attributes) : undefined;
  };

  /** Values that AdRoll's version 1 snippets keep in page globals. */
  const legacyPairs = (attributes: Fields) => {
    if (!isShim()) {
      return [];
    }
    attributes.adroll_segments =
      globals.adroll_segments ?? attributes.adroll_segments;
    attributes.adroll_email = globals.adroll_email ?? attributes.adroll_email;
    attributes.adroll_shop_id ??= globals.adroll_shop_id;
    const pairs = [];
    if (globals.adroll_p !== undefined) {
      pairs.push(`adroll_p=${escape(globals.adroll_p)}`);
    }
    if (globals.adroll_u !== undefined) {
      pairs.push(`adroll_u=${escape(globals.adroll_u)}`);
    }
    if (globals.adroll_m !== undefined && globals.adroll_m_type !== undefined) {
      pairs.push(
        `adroll_m=${escape(globals.adroll_m)}`,
        `adroll_m_type=${escape(globals.adroll_m_type)}`
      );
    }
    return pairs;
  };
  const clearLegacy = () => {
    if (isShim()) {
      state.clear("adroll_conversion_value");
      state.clear("adroll_conversion_value_in_dollars");
      state.clear("adroll_currency");
      state.clear("adroll_email");
      state.clear("adroll_segments");
      state.clear("adroll_user_identifier");
    }
  };
  const pagePairs = () => {
    const pairs = [];
    const user = globals.adroll_user_identifier;
    if (isMeaningful(user) && user !== "example_user_id") {
      pairs.push(`user_identifier=${encodeURIComponent(plain(user).trim())}`);
    }
    const click = new URLSearchParams(location.search).get("adct");
    if (click && click !== "undefined" && click !== globals.adct) {
      state.set("adct", click);
      pairs.push(`adct=${escape(click)}`);
    }
    const loading = startedAt - performance.timing.domLoading;
    if (loading > 0) {
      pairs.push(`p0=${loading}`);
    }
    return pairs;
  };
  const segmentPath = (attributes: Fields) => {
    const visits = visitor.visits();
    const pairs = [
      `adroll_s_ref=${escape(document.referrer)}`,
      `keyw=${escape(keywords())}`,
      ...legacyPairs(attributes),
    ];
    const segment =
      textOf(attributes.segment_name) || attributes.adroll_segments;
    if (isText(segment) && isMeaningful(segment) && segment.trim()) {
      pairs.push(`name=${escape(segment.toLowerCase())}`);
    }
    pairs.push(
      ...conversionPairs(attributes, (text) => text),
      ...emailPairs(attributes),
      ...pagePairs()
    );
    const data = external(attributes);
    if (data !== undefined) {
      pairs.push(data);
    }
    pairs.push(`adroll_version=${version()}`);
    clearLegacy();
    const known = cookiesWork() ? `cookie=${escape(visits)}` : "no-cookies=1";
    const path = `/${account}?${[known, ...pairs].join("&")}`;
    if (path.length <= longestAddress) {
      return path;
    }
    visitor.forgetVisits();
    return `/${account}?${["cookie=", ...pairs].join("&")}`;
  };

  /** Ask for the visitor's audience. The reply's headers name it. */
  const requestSegment = async (event: string, attributes: Fields | null) => {
    if (network.isClosed()) {
      return;
    }
    const values = Object.fromEntries(
      Object.entries(attributes ?? {}).map(([name, value]) => [
        name,
        value instanceof Object ? JSON.stringify(value) : value,
      ])
    );
    const path = segmentPath(values);
    const reply = network.load(network.address(`/segment${path}`));
    if (globals.__adroll_consent_data?.isipv6) {
      network.image(network.secondAddress(`/seg4${path}`));
    }
    const response = await reply;
    if (!response || event === "recordUser") {
      return;
    }
    const headers = Object.fromEntries(
      [...response.headers].filter(([name]) => name.startsWith("x-"))
    );
    if (headers["x-segment-eid"] !== undefined) {
      state.set("adroll_seg_eid", headers["x-segment-eid"]);
    }
    if (headers["x-rule-type"] !== undefined) {
      state.set("adroll_rule_type", headers["x-rule-type"]);
    }
    dynamicCallbacks.notify(event, attributes, headers);
  };

  const sendEvent = (event: string, attributes: Fields | null) => {
    const own = attributes && without(attributes);
    network.image(
      network.address(
        `/uev/${account}/?${[
          `event_name=${encodeURIComponent(event)}`,
          `adroll_version=${version()}`,
          ...(own
            ? [
                `event_attributes=${encodeURIComponent(JSON.stringify(own))}`,
                ...conversionPairs(own, encodeURIComponent),
              ]
            : []),
        ].join("&")}`
      )
    );
  };
  const sendProductPage = (pairs: string[]) =>
    // AdRoll writes these parameters in reverse order.
    network.image(
      network.address(`/p/${advertiserId}/?${pairs.toReversed().join("&")}`)
    );
  const sendLegacyProduct = () => {
    const custom = customData() ?? {};
    const rules = settings.productRules ?? {};
    const found = custom.product_id ? undefined : findProduct(rules);
    const id = custom.product_id ?? found?.id;
    if (!id) {
      return;
    }
    sendProductPage([
      ...productPairs("adroll_product_id", id),
      ...productPairs(
        "adroll_product_category_id",
        custom.adroll_product_category_id
      ),
      ...productPairs(
        "adroll_product_group",
        custom.product_group ?? found?.group
      ),
      ...productPairs("adroll_product_action", custom.product_action),
      externalData({}),
    ]);
  };
  const sendProducts = (event: string, attributes: Fields | null) => {
    if (isShim()) {
      sendLegacyProduct();
      return;
    }
    const products = productsOf(attributes, settings.productRules ?? {});
    if (products.length === 0) {
      sendEvent(event, attributes);
      return;
    }
    const data = external(attributes);
    sendProductPage([
      ...(event === "productView"
        ? []
        : [`adroll_product_action=${shorten(event.toLowerCase(), true)}`]),
      `adroll_products=${encodeURIComponent(JSON.stringify(products))}`,
      `adroll_version=${version()}`,
      ...(data === undefined ? [] : [data]),
    ]);
    sendEvent(event, {
      ...attributes,
      products: attributes?.products || products,
    });
  };

  const sendContact = (
    values: IdentityPair[],
    advertiser: string,
    shared: boolean
  ) =>
    network.image(
      network.address(
        `${identityPath(shared)}/${advertiser}/?epq=${encodeIdentity(values)}`
      )
    );
  const crossDevice = settings.crossDevice === true;
  /** Send the digests of an address for this and any included advertisers. */
  const sendEmail = (email: string, source?: string, shared = crossDevice) => {
    state.set("_adroll_email", email);
    const values = digestsOf(email);
    if (source) {
      values.push(["idsource", source]);
    }
    for (const id of [advertiserId, ...(settings.includedAdvertisers ?? [])]) {
      sendContact(values, id, shared);
    }
  };
  const loaded: (() => void)[] = [];
  let isLoaded = false;

  return {
    cookieCallbacks,
    dynamicCallbacks,
    identify(attributes: IdentityAttributes, source?: string) {
      const { email, userId } = attributes;
      if (email || userId) {
        const pairs: IdentityPair[] = [
          ["idsource", source || "adroll-identify"],
        ];
        if (email) {
          const address = email.trim().toLowerCase();
          pairs.push(["email", address], ...hashedPairs(address));
        }
        if (userId) {
          pairs.push(["user_identifier", String(userId)]);
        }
        sendContact(pairs, advertiserId, crossDevice);
      }
      if (email) {
        state.set("_adroll_email", email);
      }
      const rest = without(attributes, ["email", "userId"]);
      if (rest) {
        const url = network.address(
          `/uat/${account}/?user_attributes=${encodeURIComponent(JSON.stringify(rest))}`
        );
        network.image(source ? `${url}&idsource=${source}` : url);
      }
      identifyCallbacks.notify(attributes, source);
    },
    identifyCallbacks,
    /** Send only the digests of an address, once the pixel has loaded. */
    identifyEmail(email: string) {
      const send = () =>
        settings.emailCapture
          ? sendEmail(email, "sendrolling")
          : sendEmail(email, "adroll-identify-email", false);
      if (isLoaded) {
        send();
      } else {
        loaded.push(send);
      }
    },
    /** Run work that waits for the pixel. */
    ready() {
      isLoaded = true;
      for (const task of loaded.splice(0)) {
        task();
      }
    },
    recordUser(attributes: Fields = {}) {
      if (Object.keys(attributes).length > 0) {
        state.set("adroll_page_properties", attributes);
      } else {
        state.clear("adroll_page_properties");
      }
      return requestSegment("recordUser", attributes);
    },
    /** Hold work back again and drop what waits. */
    reset() {
      isLoaded = false;
      loaded.length = 0;
      state.clear("_adroll_email");
      state.clear("adroll_page_properties");
    },
    sendEmail,
    setProperties(attributes: Fields) {
      const current = globals.adroll_page_properties;
      if (current) {
        Object.assign(current, attributes);
      } else {
        state.set("adroll_page_properties", attributes);
      }
    },
    async track(event: string, attributes?: Fields | null) {
      if (!event || !globals.__adroll_consent || network.isClosed()) {
        return;
      }
      const page = globals.adroll_page_properties;
      let values: Fields | null = null;
      if (isFields(attributes)) {
        values = page ? Object.assign(page, attributes) : attributes;
      } else if (page) {
        values = lowerNames(page);
      }
      if (event === "pageView") {
        await requestSegment("fbDynoCallback", values);
        return;
      }
      if (productEvents.has(event)) {
        sendProducts(event, values);
      } else {
        sendEvent(event, values);
      }
      trackCallbacks.notify(event, values);
    },
    trackCallbacks,
  };
};
export type Tracker = ReturnType<typeof createTracker>;
