import { readHints } from "@ownside/core/hints";

import type { Wire } from "./fields.js";

const withoutQuery = (address: string) => address.split("?")[0] ?? "";
const encodeText = (text: string) =>
  encodeURIComponent(text).replaceAll("%2C", ",");
export const isFramed = () => window !== window.top;

// A frame reports the page that embeds it.
const embedder = () => {
  try {
    let frame: Window = window;
    for (let depth = 0; depth <= 5 && frame !== window.top; depth += 1) {
      const { referrer } = frame.document;
      if (referrer && referrer.toLowerCase() !== "about:blank") {
        return referrer;
      }
      frame = frame.parent;
    }
  } catch {
    // Another origin hides the rest of the chain.
  }
};

/** The page address and its referrer. */
export const pageAddress = (override: string | undefined, bare: boolean) => {
  const clean = bare ? withoutQuery : (address: string) => address;
  const outer = override || (isFramed() ? embedder() : undefined);
  if (outer) {
    return { page: clean(outer), referrer: "" };
  }
  const page = clean(location.href);
  return {
    page: page.includes(location.hash) ? page : page + location.hash,
    referrer: clean(document.referrer),
  };
};

const phases = [
  "unloadEventStart",
  "unloadEventEnd",
  "redirectStart",
  "redirectEnd",
  "fetchStart",
  "domainLookupStart",
  "domainLookupEnd",
  "connectStart",
  "connectEnd",
  "secureConnectionStart",
  "requestStart",
  "responseStart",
  "responseEnd",
  "domLoading",
  "domInteractive",
  "domContentLoadedEventStart",
  "domContentLoadedEventEnd",
  "domComplete",
  "loadEventStart",
  "loadEventEnd",
] as const;
interface Timed {
  timing?: PerformanceTiming;
  navigation?: PerformanceNavigation;
}
/** Load time and, on request, the full navigation timing. */
export const loadTimes = (wire: Wire, detailed: boolean) => {
  const { navigation, timing }: Timed = globalThis.performance ?? {};
  if (!timing) {
    return;
  }
  const start = timing.navigationStart;
  const end = timing.loadEventEnd || timing.domContentLoadedEventEnd;
  if (end) {
    wire.set("lt", String(end - start));
  }
  if (!detailed) {
    return;
  }
  const offsets = phases.map((phase) =>
    timing[phase] ? timing[phase] - start : ""
  );
  const text = [start, ...offsets].join(",");
  if (text.length <= 150) {
    wire.set("pt", text);
  }
  if (navigation) {
    wire.set("pn", `${navigation.type},${navigation.redirectCount}`);
  }
};

/** Screen size and the automation flag, on every event. */
export const deviceFields = (wire: Wire) => {
  const values = [
    ["sw", screen.width],
    ["sh", screen.height],
    ["sc", screen.colorDepth],
  ] as const;
  for (const [name, value] of values) {
    if (value) {
      wire.set(name, String(value));
    }
  }
  if (navigator.webdriver) {
    wire.set("nwd", "1");
  }
};

// The 32-bit string hash popularized by Java, over the sorted plugin names.
const pluginHash = () => {
  const plugins = Array.from(navigator.plugins ?? [], ({ name }) => name);
  let hash = 0;
  for (const unit of plugins.toSorted().join("").split("")) {
    hash = Math.imul(hash, 31) + (unit.codePointAt(0) ?? 0);
    hash = hash > 2_147_483_647 ? hash - 4_294_967_296 : hash;
  }
  return String(hash);
};

/** Fields that describe the document on page events. */
export const documentFields = (wire: Wire) => {
  wire.set("pi", pluginHash());
  if (navigator.language) {
    wire.set("lg", navigator.language);
  }
  deviceFields(wire);
  if (document.title && !wire.has("tl")) {
    wire.set("tl", encodeText(document.title));
  }
  const keywords = document.head.querySelector<HTMLMetaElement>(
    'meta[name="keywords"], meta#keywords'
  );
  if (keywords?.content) {
    wire.set("kw", encodeText(keywords.content));
  }
  if (navigator.maxTouchPoints) {
    wire.set("mtp", String(navigator.maxTouchPoints));
  }
};

interface LabelledNavigator extends Navigator {
  cookieDeprecationLabel?: { getValue: () => Promise<string> };
  userAgentData?: { platform?: string };
}
export interface Hints {
  platform?: string;
  label?: string;
}
/** Asynchronous browser details, or undefined when there is nothing to ask. */
export const browserHints = () => {
  const source: LabelledNavigator = navigator;
  const windows = source.userAgentData?.platform === "Windows";
  const labels = source.cookieDeprecationLabel;
  if (!windows && !labels) {
    return;
  }
  const read = async () => {
    const [platform, label] = await Promise.allSettled([
      windows ? readHints(["platformVersion"]) : undefined,
      labels?.getValue(),
    ]);
    const hints: Hints = {};
    const version =
      platform.status === "fulfilled" && platform.value?.platformVersion;
    if (version) {
      hints.platform = version;
    }
    if (label.status === "fulfilled" && label.value) {
      hints.label = label.value;
    }
    return hints;
  };
  return read();
};
