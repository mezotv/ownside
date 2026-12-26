import { wrapMethod } from "@ownside/replay/patch";

import {
  arrayOf,
  guarded,
  inspect,
  isItems,
  isNumeric,
  isString,
  itemsOf,
  member,
  numericOf,
  stringOf,
} from "./items.js";
import type { Item, Items } from "./items.js";
import type { Network } from "./network.js";

type Settle = (response: Items) => void;
interface HttpPlugin {
  getDataSerializer?: () => string;
  getHeaders?: (host: string) => Item;
  sendRequest: (
    url: string,
    options: Items,
    onSuccess: Settle,
    onFailure: Settle
  ) => Item;
}
interface AppWindow {
  cordova?: { plugin?: { http?: HttpPlugin } };
}

const browserPlatforms = new Set(["desktop", "mobileweb", "pwa"]);
const methods = [
  "get",
  "put",
  "post",
  "patch",
  "head",
  "delete",
  "options",
  "upload",
  "download",
];
// oxlint-disable-next-line unicorn/text-encoding-identifier-case -- the name that the plugin uses
const plainText = "utf8";
const readable = ["urlencoded", "json", plainText];
const binary = ["raw", "multipart"];

const choose = (choices: string[], value: Item, label: string) => {
  const name = stringOf(value)?.trim().toLowerCase();
  if (name === undefined || !choices.includes(name)) {
    throw new Error(`${label} must be one of: ${choices.join(", ")}`);
  }
  return name;
};
const encodeParams = (params: Items) =>
  Object.entries(params)
    .map(
      ([name, value]) =>
        `${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`
    )
    .join("&");
const withParams = (address: string, params: Items) => {
  const query = encodeParams(params);
  if (!address || !query) {
    return address;
  }
  const { hash, host, pathname, protocol, search } = new URL(address);
  return `${protocol}//${host}${pathname}${search ? `${search}&` : "?"}${query}${hash}`;
};
const describeBody = (data: Item, serializer: string) => {
  if (serializer === "multipart") {
    throw new Error("INSTANCE_TYPE_MISMATCH_DATA FormData");
  }
  if (serializer === "raw") {
    throw new Error("TYPE_MISMATCH_DATA Uint8Array, ArrayBuffer");
  }
  if (serializer === plainText) {
    if (!isString(data)) {
      throw new Error("TYPE_MISMATCH_DATA string");
    }
    return data;
  }
  if (!isItems(data) && !Array.isArray(data)) {
    throw new Error(
      `TYPE_MISMATCH_DATA ${serializer === "json" ? "array, object" : "object"}`
    );
  }
  return JSON.stringify(data, undefined, 2);
};
const readSerializer = (options: Items, plugin: HttpPlugin) => {
  const name = options.serializer || plugin.getDataSerializer?.();
  const label = "serializer / data payload type";
  return isString(name) && readable.includes(name.trim().toLowerCase())
    ? { data: options.data, serializer: choose(readable, name, label) }
    : { data: {}, serializer: choose(binary, name, label) };
};
const checkTexts = (values: Item, message: string) => {
  const isValid = Object.values(itemsOf(values)).every(isString);
  if (!isValid) {
    throw new Error(message);
  }
  return itemsOf(values);
};
const describeFailure = (error: Item) =>
  `LogRocket fetch error: ${String(member(error, "message"))}`;
const readStatus = (status: Item) =>
  isNumeric(status) && status >= 100 && status < 600 ? status : 0;

/** Record requests that an Ionic app makes with the Cordova HTTP plugin. */
export const observeIonic = (network: Network, signal: AbortSignal) => {
  // SAFETY: Cordova adds this optional member, whose shape its documentation gives.
  const plugin = (window as Window & AppWindow).cordova?.plugin?.http;
  const platforms = arrayOf(
    member(member(inspect(window), "ionic"), "platforms")
  );
  const isBrowser = platforms.some(
    (platform) => isString(platform) && browserPlatforms.has(platform)
  );
  if (!plugin?.sendRequest || isBrowser) {
    return;
  }
  const open = new Map<string, string>();
  let count = 0;
  const announce = (id: string, url: string, options: Items) => {
    const initiatorType = "IONIC";
    try {
      const { data, serializer } = readSerializer(options, plugin);
      const own = checkTexts(
        options.headers,
        "Invalid header type, must be string"
      );
      const method = choose(methods, options.method, "method");
      // LogRocket reports lists as invalid too, although the plugin accepts them.
      const params = checkTexts(
        options.params,
        "Invalid param, must be of type string or array"
      );
      const headers = {
        ...itemsOf(plugin.getHeaders?.("*")),
        ...itemsOf(plugin.getHeaders?.(new URL(url).host)),
        ...own,
      };
      open.set(id, method.toUpperCase());
      network.addRequest(id, {
        body: describeBody(data || {}, serializer),
        headers,
        initiatorType,
        method: method.toUpperCase(),
        url: withParams(url, params),
      });
    } catch (error) {
      network.addRequest(id, {
        body: describeFailure(inspect(error)),
        headers: {},
        initiatorType,
        method: (stringOf(options.method) ?? "get").toUpperCase(),
        url,
      });
    }
  };
  const respond = (id: string, response: Items, isSuccess: boolean) => {
    const method = open.get(id);
    open.delete(id);
    if (method === undefined || signal.aborted || network.isIgnored(id)) {
      return;
    }
    network.addResponse(id, {
      body: isSuccess ? response.data : response.error,
      headers: itemsOf(response.headers),
      method,
      status: readStatus(numericOf(response.status)),
      url: stringOf(response.url) ?? "",
    });
  };
  const restore = wrapMethod(
    plugin,
    "sendRequest",
    (original) =>
      function sendRequest(
        this: HttpPlugin,
        url,
        options,
        onSuccess,
        onFailure
      ) {
        count += 1;
        const id = `ionic-${count}`;
        guarded(() => announce(id, url, itemsOf(options)));
        return original.call(
          this,
          url,
          options,
          (response) => {
            guarded(() => respond(id, response, true));
            onSuccess(response);
          },
          (response) => {
            guarded(() => respond(id, response, false));
            onFailure(response);
          }
        );
      }
  );
  signal.addEventListener("abort", restore, { once: true });
};
