import { sha256Hex } from "@ownside/core/digests";
import { request } from "@ownside/core/request";
import {
  fieldsOf,
  isFlag,
  isNumber,
  isText,
  listOf,
  parseFields,
  parseValue,
} from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import type { MessagingChoice } from "./event-properties.js";
import type { Runtime } from "./runtime.js";
import { siteDomain } from "./storage.js";

export interface ProductQuery {
  includeProductData?: boolean | undefined;
  includeProductInterest?: string | undefined;
  skus: string[];
  timeframes?: string[] | undefined;
}
export interface ActivityQuery {
  type?: string[];
  whitelist?: string[];
}
const json = { "Content-Type": "application/json" };
const usualAffinities = 10;
const tealiumPause = 2000;

/** Pick the custom address that belongs to the domain of this page. */
const customDomain = (addresses: Value) => {
  if (!isText(addresses)) {
    return;
  }
  const known = addresses.split(",").map((address) => {
    const dot = address.indexOf(".");
    return { domain: address.slice(dot + 1), prefix: address.slice(0, dot) };
  });
  const labels = location.hostname.split(".");
  return labels
    .slice(0, -1)
    .map((_label, index) => labels.slice(index).join("."))
    .map((host) => known.find(({ domain }) => domain === host))
    .find(Boolean);
};

/** Exchange data about the visitor with Dynamic Yield's other services. */
export const createVisitorData = (runtime: Runtime) => {
  const { consent, data, enabled, hooks, hosts, section, signal, state } =
    runtime;
  const { storage, visitor } = runtime;
  const allowed = () => {
    const { promise, resolve } = Promise.withResolvers<null>();
    const proceed = () => resolve(null);
    // A stopped tag sends nothing, but callers still get an answer.
    if (signal.aborted) {
      proceed();
    }
    signal.addEventListener("abort", proceed, { once: true });
    consent.whenAllowed(proceed);
    return promise;
  };
  const send = async (options: Parameters<typeof request>[0]) => {
    await allowed();
    return await request({ signal, ...options });
  };
  const read = async (options: Parameters<typeof request>[0]) => {
    const { status, text } = await send(options);
    if (status < 200 || status >= 300) {
      throw new Error(`Dynamic Yield answered with status ${status}.`);
    }
    return parseValue(text);
  };

  const mirror = async (host: string, domain: string) => {
    const { status } = await send({
      body: JSON.stringify({
        domain: `.${domain}`,
        maxAge: 31_536_000,
        name: "_dyid_server",
        path: "/",
        sameSite: "Strict",
        value: visitor(),
      }),
      credentials: true,
      url: `//${host}/cookieMirror`,
    });
    if (status === 0 && !signal.aborted) {
      hooks.onError?.("cookie mirror", `No answer from ${host}`);
    }
  };
  const sendTealium = async (values: string) => {
    const time = Date.now();
    const key = "_dy_tealium_hash_data_and_ts";
    const last = parseFields(storage.read(key));
    const hash = sha256Hex(values);
    if (last?.hash_data === hash && time - Number(last.ts) < tealiumPause) {
      return;
    }
    const { status } = await send({
      body: values,
      headers: { "Content-type": "application/json" },
      url: `${hosts.metadata}/update/section/${section}/id/${visitor()}/ts/${time}/tealium`,
    });
    if (status === 200) {
      storage.write(key, JSON.stringify({ hash_data: hash, ts: time }));
    }
  };

  return {
    /** What the visitor did lately. */
    activities: async ({ type = [], whitelist = [] }: ActivityQuery = {}) => {
      const query = new URLSearchParams([
        ...type.map((item) => ["type", item]),
        ...whitelist.map((item) => ["whitelist", item]),
      ]).toString();
      const path = `/sections/${section}/users/${visitor()}/activities`;
      return await read({
        method: "GET",
        url: `https://${hosts.st}${path}${query && `?${query}`}`,
      });
    },
    /** The visitor's strongest interests. */
    affinities: async (count: number = usualAffinities) => {
      if (!isNumber(count)) {
        throw new TypeError("maxCategoryCount needs to be a number");
      }
      const query = new URLSearchParams({
        limit: String(count),
        sec: String(section),
        uid: visitor(),
      });
      return await read({
        method: "GET",
        url: `https://${hosts.rcom}/userAffinities?${query}`,
      });
    },
    /** Let the site's own server keep the visitor id in a cookie. */
    mirrorCookie() {
      if (!enabled("USE_DYID_SERVER")) {
        return;
      }
      if (enabled("CUSTOM_DOMAIN")) {
        const custom = customDomain(state.subdomainURLs);
        if (custom) {
          void mirror(`${custom.prefix}.${custom.domain}`, custom.domain);
        }
      } else if (enabled("USE_COOKIE_MIRROR")) {
        const domain = siteDomain();
        void mirror(`dy.${domain}`, domain);
      }
    },
    /** Details and popularity of products. */
    products: async ({
      includeProductData,
      includeProductInterest,
      skus,
      timeframes,
    }: ProductQuery) => {
      if (!skus.length) {
        throw new Error("no skus");
      }
      if (timeframes && !Array.isArray(timeframes)) {
        throw new Error("timeframes needs to be an array");
      }
      if (includeProductInterest && !isText(includeProductInterest)) {
        throw new Error("includeProductInterest needs to be a string");
      }
      if (includeProductData && !isFlag(includeProductData)) {
        throw new Error("includeProductData needs to be a boolean");
      }
      return await read({
        body: JSON.stringify({
          includeProductData,
          includeProductInterest,
          sectionId: section,
          skus,
          timeframes,
        }),
        headers: json,
        url: `https://${hosts.st}/pd?sec=${section}`,
      });
    },
    /** Allow or stop messages. The account's key names the sender. */
    async sendChoice({ body, path }: MessagingChoice, key: string) {
      const region = isText(data.sectionConfig?.["private-information-region"])
        ? data.sectionConfig["private-information-region"]
        : "use";
      const { status } = await send({
        body: JSON.stringify({ ...body, sectionId: section }),
        headers: { "x-api-key": key, ...json },
        url: `https://${hosts.pii.replace("%s", region)}/${path}`,
      });
      if (status !== 200 && !signal.aborted) {
        hooks.onError?.("messaging choice", `The answer was ${status}`);
      }
    },
    /** Tell AppNexus which visitor this is, at most twice. */
    syncAppNexus() {
      const count = storage.read("_dyadnxs");
      if (!state.adnxs || count === "2") {
        return;
      }
      const image = document.createElement("img");
      image.src = `https://secure.adnxs.com/getuidnb?https://px.dynamicyield.com/setextid?exttype=apn&extid=$UID&dyid=${visitor()}`;
      image.style.display = "none";
      document.body.append(image);
      signal.addEventListener("abort", () => image.remove());
      storage.write("_dyadnxs", count === "1" ? "2" : "1");
    },
    /** Pass on what Tealium AudienceStream stored about the visitor. */
    syncTealium() {
      const uses = listOf(data.sectionConfig?.data_sources).some(
        (source) =>
          String(fieldsOf(source).integrationType).toLowerCase() === "tealium"
      );
      const values = uses ? storage.read("tealium_va") : null;
      if (values) {
        void sendTealium(values);
      }
    },
  };
};
export type VisitorData = ReturnType<typeof createVisitorData>;
