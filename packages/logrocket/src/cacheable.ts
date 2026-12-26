import type { Items } from "./items.js";
import type { Sink } from "./sink.js";

const mostUrls = 500;

/** Name the assets that a viewer needs, so the server can keep copies of them. */
export const createCacheable = (sink: Sink, baseHref: string) => {
  const known = new Set<string>();
  let assets: Items[] = [];
  let isFull = false;
  return {
    add(address: string, source: "SOURCE_IMG" | "SOURCE_LINK" | "SOURCE_USE") {
      const text = address.trim();
      if (!text || text.startsWith("#") || !URL.canParse(text, baseHref)) {
        return;
      }
      const url = new URL(text, baseHref);
      if (!["http:", "https:"].includes(url.protocol)) {
        return;
      }
      const { href } = url;
      url.hash = "";
      if (known.has(url.href)) {
        return;
      }
      if (known.size < mostUrls) {
        known.add(url.href);
        assets.push({ source, url: href });
      } else if (!isFull) {
        isFull = true;
        sink.log(
          "warn",
          "LogRocket: the page has too many assets to list. The replay can lack some of them."
        );
      }
    },
    flush(time?: number) {
      if (assets.length === 0) {
        return;
      }
      const batch = assets;
      assets = [];
      known.clear();
      sink.add(
        "browser.CacheableAssetsEvent",
        () => ({ assets: batch, exceededMaxUrls: isFull }),
        { time }
      );
    },
  };
};
export type Cacheable = ReturnType<typeof createCacheable>;
