import { md5Hex } from "@ownside/core/digests";
import { tryBeacon } from "@ownside/core/transport";

import { currentConsent } from "./consent.js";
import type { PageState } from "./page.js";
import { redactAddress } from "./redaction.js";
import type { Visitor } from "./visitor.js";

const server = "https://d.adroll.com";
const secondServer = "https://ipv4.d.adroll.com";

const has = (address: string, name: string) =>
  `&${address.split("?")[1] ?? ""}`.includes(`&${name}=`);
const add = (address: string, name: string, value: string) => {
  const [path, ...query] = address.split("?");
  return `${path}?${[`${name}=${value}`, ...query.filter(Boolean)].join("&")}`;
};

export interface NetworkOptions {
  /** Whether the visitor has refused. Only consent requests go out then. */
  isRefused: () => boolean;
  signal: AbortSignal;
  state: PageState;
  /** Aborts at the next refusal, while consent requests go on. */
  trackingSignal: () => AbortSignal;
  /** Random number of this page view. */
  view: string;
  visitor: Visitor;
}
/** Build AdRoll's addresses and send requests to them. */
export const createNetwork = ({
  isRefused,
  signal,
  state,
  trackingSignal,
  view,
  visitor,
}: NetworkOptions) => {
  const { globals } = state;
  const images = new Set<HTMLImageElement>();
  signal.addEventListener("abort", () => images.clear(), { once: true });
  const request = (address: string) => {
    if (signal.aborted) {
      return;
    }
    const pixel = new Image();
    // The browser may collect an image that nothing refers to before it loads.
    images.add(pixel);
    const release = () => images.delete(pixel);
    pixel.addEventListener("load", release, { once: true });
    pixel.addEventListener("error", release, { once: true });
    pixel.src = address;
  };
  const image = (address: string) => {
    if (!isRefused()) {
      request(address);
    }
  };
  const fetchReply = async (address: string, init: RequestInit = {}) => {
    try {
      return await fetch(address, { credentials: "include", signal, ...init });
    } catch {
      // The pixel does not repeat failed requests.
    }
  };
  /** The reply is dropped when the visitor refuses before it arrives. */
  const load = async (address: string, init?: RequestInit) => {
    if (signal.aborted || isRefused()) {
      return;
    }
    const active = trackingSignal();
    const response = await fetchReply(address, { ...init, signal: active });
    return active.aborted ? undefined : response;
  };
  /** Complete an address with the page, the visitor and the consent string. */
  const address = (path: string, host = server) => {
    let url = `${host}${path}`;
    if (globals.adroll_tpc) {
      url = add(url, "adroll_tpc", encodeURIComponent(globals.adroll_tpc));
    }
    if (globals.adroll_tag_source && !has(url, "ats1")) {
      url = add(url, "ats1", encodeURIComponent(globals.adroll_tag_source));
    }
    if (!has(url, "arrfrr")) {
      url = add(
        url,
        "arrfrr",
        encodeURIComponent(redactAddress(location.href))
      );
    }
    if (!has(url, "pv")) {
      url = add(url, "pv", view);
    }
    const id = visitor.read();
    // AdRoll's URL parser reads text before an at sign as a user name, so it does not
    // recognize its own server in such an address and leaves the ID out.
    if (id && !url.includes("@")) {
      const agent = md5Hex(navigator.userAgent.toLowerCase()).slice(0, 8);
      url = add(add(url, "adroll_fpc", encodeURIComponent(id)), "af0", agent);
    }
    const consent = currentConsent(state)?.arconsent;
    return consent ? add(url, "_arc", encodeURIComponent(consent)) : url;
  };
  return {
    address,
    /** Requests about the choice itself, which also go out after a refusal. */
    consent: {
      image: request,
      load: async (url: string) =>
        signal.aborted ? undefined : await fetchReply(url),
    },
    image,
    isClosed: () => signal.aborted || isRefused(),
    load,
    /** Post JSON text. */
    async post(path: string, body: string, keepalive = true) {
      await load(address(path), {
        body,
        headers: { "Content-Type": "application/json" },
        keepalive,
        method: "POST",
      });
    },
    secondAddress: (path: string) => address(path, secondServer),
    /** Report something about the pixel itself. The reply does not matter. */
    signal(url: string) {
      if (signal.aborted || isRefused()) {
        return;
      }
      if ("sendBeacon" in navigator) {
        tryBeacon(url);
      } else {
        image(url);
      }
    },
    view,
  };
};
export type Network = ReturnType<typeof createNetwork>;
