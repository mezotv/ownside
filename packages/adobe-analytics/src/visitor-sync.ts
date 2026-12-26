import { isFields, isPresent, isText, listOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { isWebAddress } from "./page-safety.js";
import type { Page } from "./page.js";
import type { VisitorStore } from "./visitor-store.js";
import type {
  PublishResult,
  ServiceResponse,
  SyncResult,
  VisitorConfig,
} from "./visitor-types.js";

const day = 864e5;
const longestList = 649;
const loadedClass = "aamIframeLoaded";
const parentPrefix = /^---destpub-to-parent---/u;
/** A name becomes part of the host of the frame, so it must not end the host. */
const hostPart = /^[a-z\d-]+(?:\.[a-z\d-]+)*$/iu;
const encoded = (parts: (number | string)[]) => parts.map(encodeURIComponent);
const today = () => Math.ceil(Date.now() / day);

interface Sync {
  fireURLSync: boolean;
  id: string;
  syncOnPage: boolean;
  tag: string;
  ttl: number;
  urls: string[];
}
const syncsOf = (result: SyncResult): Sync[] =>
  listOf(result.ibs)
    .filter(isFields)
    .map((item: Fields) => ({
      fireURLSync: Boolean(item.fireURLSync),
      id: String(item.id ?? ""),
      syncOnPage: Boolean(item.syncOnPage),
      tag: String(item.tag ?? ""),
      ttl: Number(item.ttl) || 0,
      urls: listOf(item.url).filter(isText),
    }));

/** Pass partner syncs to the ID service's frame, or request them on the page. */
export const createVisitorSync = (
  { host, later, signal }: Page,
  config: VisitorConfig,
  store: VisitorStore
) => {
  let frame: HTMLIFrameElement | undefined;
  let subdomain = "";
  let address = "";
  let wanted = false;
  let loaded = false;
  let cookiesKnown = false;
  let partnerCookies = true;
  let regionChanged = false;
  const seen = new Set<string>();
  const waiting: SyncResult[] = [];
  const messages: string[] = [];
  const onLoad: ((result: PublishResult) => void)[] = [];
  const container = config.idSyncContainerID || 0;

  const enabled = () => !(config.idSyncDisableSyncs || config.disableIdSyncs);
  const allowsFrame = () =>
    enabled() &&
    !(
      config.idSyncDisable3rdPartySyncing ||
      config.disableThirdPartyCookies ||
      config.disableThirdPartyCalls
    );
  const frameAddress = () => {
    const secure = config.loadSSL !== false;
    const server = secure
      ? `https://${config.idSyncSSLUseAkamai ? "fast." : ""}`
      : "http://fast.";
    return `${server}${subdomain}.demdex.net/dest5.html?d_nsid=${container}#${encodeURIComponent(location.origin)}`;
  };
  const post = (text: string) => {
    if (frame?.contentWindow && address) {
      frame.contentWindow.postMessage(text, new URL(address).origin);
    }
  };
  const sendMessages = () => {
    if (enabled() && loaded && messages.length) {
      const reset = regionChanged ? "---destpub-clear-dextp---" : "";
      regionChanged = false;
      post(
        encoded([reset, "---destpub-combined---"]).join("") +
          messages.splice(0).join("%01")
      );
    }
  };

  /** Read the partners that were synced on this page and are still current. */
  const current = (list: string) =>
    (store.get(list) ?? "")
      .split("*")
      .filter((entry) => Number(entry.split("-")[1]) > today());
  const remember = (list: string, { id, ttl }: Sync) => {
    const entries = [
      ...current(list).filter((entry) => !entry.startsWith(`${id}-`)),
      `${id}-${today() + Math.ceil(ttl / 60 / 24)}`,
    ];
    if (entries.join("*").length > longestList) {
      entries.sort(
        (first, second) =>
          Number(first.split("-")[1]) - Number(second.split("-")[1])
      );
      while (entries.join("*").length > longestList) {
        entries.shift();
      }
    }
    store.set(list, entries.join("*"));
  };
  const due = (list: string, id: string) => {
    store.load();
    return !current(list).some((entry) => entry.startsWith(`${id}-`));
  };
  const syncOnPage = (sync: Sync) => {
    if (sync.tag !== "img" || !due("MCSYNCSOP", sync.id)) {
      return;
    }
    for (const url of sync.urls.filter(isWebAddress)) {
      const image = new Image();
      image.addEventListener(
        "load",
        () => {
          store.load();
          remember("MCSYNCSOP", sync);
        },
        { signal }
      );
      image.src = url.startsWith("//")
        ? `${config.loadSSL === false ? "http:" : "https:"}${url}`
        : url;
    }
  };
  const syncInFrame = (sync: Sync) => {
    const message = [
      ...encoded(["ibs", sync.id, sync.tag]),
      encoded(sync.urls).join(","),
      ...encoded([sync.ttl || ""]),
      "",
      "",
      String(sync.fireURLSync),
    ].join("|");
    if (partnerCookies) {
      messages.push(message);
    } else if (sync.fireURLSync && due("MCSYNCS", sync.id)) {
      messages.push(message);
      remember("MCSYNCS", sync);
    }
  };
  const process = (result?: SyncResult) => {
    const key = result?.ibs ? JSON.stringify(result.ibs) : undefined;
    if (result && key && !seen.has(key)) {
      seen.add(key);
      waiting.push(result);
      for (const sync of syncsOf(result)) {
        if (sync.syncOnPage) {
          syncOnPage(sync);
        }
      }
    }
    if (cookiesKnown || loaded) {
      for (const item of waiting.splice(0)) {
        for (const sync of syncsOf(item)) {
          if (!sync.syncOnPage) {
            syncInFrame(sync);
          }
        }
      }
    }
    sendMessages();
  };

  const finishLoading = (message: string) => {
    loaded = true;
    for (const answer of onLoad.splice(0)) {
      answer({ message });
    }
    process();
  };
  const attach = () => {
    if (frame || signal.aborted) {
      return;
    }
    if (!document.body) {
      later(30, attach);
      return;
    }
    let id = `destination_publishing_iframe_${subdomain}_${container}`;
    const existing = document.querySelector(`#${CSS.escape(id)}`);
    if (existing instanceof HTMLIFrameElement) {
      frame = existing;
      if (existing.className === loadedClass) {
        finishLoading(
          "The destination publishing iframe already exists from a different library, and had loaded already."
        );
        return;
      }
    } else {
      id += existing ? "_2" : "";
      frame = document.createElement("iframe");
      frame.sandbox.add("allow-scripts", "allow-same-origin");
      frame.title = "Adobe ID Syncing iFrame";
      frame.id = id;
      frame.name = `${id}_name`;
      frame.style.cssText = "display: none; width: 0; height: 0;";
      frame.src = address;
      signal.addEventListener("abort", () => frame?.remove(), { once: true });
    }
    const opened = frame;
    opened.addEventListener(
      "load",
      () => {
        opened.className = loadedClass;
        finishLoading(
          "The destination publishing iframe was attached and loaded successfully."
        );
      },
      { signal }
    );
    if (!opened.isConnected) {
      document.body.append(opened);
    }
  };
  const attachWhenReady = () => {
    if (!(allowsFrame() && wanted && subdomain && address) || frame) {
      return false;
    }
    if (
      config.idSyncAttachIframeOnWindowLoad &&
      document.readyState !== "complete"
    ) {
      return true;
    }
    attach();
    return true;
  };
  const useSubdomain = (name: string) => {
    subdomain = hostPart.test(name) ? name : "";
    address = subdomain && frameAddress();
  };

  const listen = () => {
    host.addEventListener("load", () => attachWhenReady(), { signal });
    host.addEventListener(
      "message",
      ({ data, origin, source }: MessageEvent<string>) => {
        if (
          !address ||
          origin !== new URL(address).origin ||
          source !== frame?.contentWindow ||
          !isText(data) ||
          !parentPrefix.test(data)
        ) {
          return;
        }
        const [name, value] = data.replace(parentPrefix, "").split("|");
        if (name === "canSetThirdPartyCookies") {
          partnerCookies = value === "true";
          cookiesKnown = true;
          process();
        }
      },
      { signal }
    );
  };

  return {
    enabled,
    listen,
    /** Take the partner syncs of an answer from the ID service. */
    process(response: ServiceResponse) {
      const result: SyncResult = {
        ibs: response.ibs,
        subdomain: isText(response.subdomain) ? response.subdomain : "",
      };
      if (!address && result.subdomain) {
        useSubdomain(result.subdomain);
      }
      if (listOf(result.ibs).length) {
        wanted = true;
      }
      attachWhenReady();
      if (config.idSyncIDCallResult) {
        config.idSyncIDCallResult(result);
      } else {
        process(result);
      }
      config.idSyncAfterIDCallResult?.(result);
    },
    publish(
      name: string,
      given: string[],
      answer: (result: PublishResult) => void
    ) {
      messages.push(...given);
      if (frame) {
        answer({
          message:
            "The destination publishing iframe is already attached and loaded.",
        });
        process();
        return;
      }
      if (!store.get("MCMID")) {
        onLoad.push(({ message }) => {
          answer({
            message: `Attempted to attach and load the destination publishing iframe through normal Visitor API processing. Result: ${message}`,
          });
        });
        return;
      }
      useSubdomain(name);
      wanted = true;
      if (!(allowsFrame() && address)) {
        answer({
          error:
            "Encountered a problem in attempting to attach and load the destination publishing iframe through this API call.",
        });
        return;
      }
      onLoad.push(({ message }) => {
        answer({
          message: `Attempted to attach and load the destination publishing iframe through this API call. Result: ${message}`,
        });
      });
      attach();
    },
    /** Queue a sync that the page asked for. */
    queue(message: string) {
      messages.push(message);
      process();
    },
    get ready() {
      return allowsFrame();
    },
    /** Store the region of the nearest data center. */
    region(response: ServiceResponse, lifetime: number) {
      const known = store.get("MCAAMLH");
      const region = response.d_region || response.dcs_region;
      if (!isPresent(region) || !region) {
        return known ?? "";
      }
      store.expire("MCAAMLH", lifetime);
      store.set("MCAAMLH", region === Number(region) ? region : String(region));
      if (known && Number(known) !== Number(region)) {
        regionChanged = true;
        store.set("MCSYNCSOP", "");
        store.set("MCSYNCS", "");
      }
      return String(region);
    },
  };
};
export type VisitorSync = ReturnType<typeof createVisitorSync>;
