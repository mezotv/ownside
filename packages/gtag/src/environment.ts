import { readHints } from "@ownside/core/hints";

import type { Query } from "./encoding.js";

interface LabelledNavigator extends Navigator {
  cookieDeprecationLabel?: { getValue: () => Promise<string> };
}

const brandList = (brands: { brand: string; version: string }[] = []) =>
  brands
    .map(
      ({ brand, version }) =>
        `${encodeURIComponent(brand)};${encodeURIComponent(version || "")}`
    )
    .join("|");

const describeHints = async (): Promise<Query> => {
  const hints = await readHints([
    "platform",
    "platformVersion",
    "architecture",
    "model",
    "uaFullVersion",
    "bitness",
    "fullVersionList",
    "wow64",
  ]);
  return hints
    ? {
        uaa: hints.architecture ?? "",
        uab: hints.bitness ?? "",
        uafvl: brandList(hints.fullVersionList),
        uam: hints.model ?? "",
        uamb: hints.mobile ? "1" : "0",
        uap: hints.platform ?? "",
        uapv: hints.platformVersion ?? "",
        uaw: hints.wow64 ? "1" : "0",
      }
    : {};
};

const isTopWindow = () => {
  try {
    if (window.top === window) {
      return 0;
    }
    return window.top?.location.href ? 1 : 2;
  } catch {
    return 2;
  }
};

const navigationKind = () => {
  const [entry] = performance.getEntriesByType("navigation");
  const kinds = new Map<string, string>(
    Object.entries({
      back_forward: "h",
      navigate: "n",
      prerender: "p",
      reload: "r",
    })
  );
  return entry instanceof PerformanceNavigationTiming
    ? (kinds.get(entry.type) ?? "x")
    : "u";
};

const learnLabel = (nav: LabelledNavigator, store: (label: string) => void) => {
  const { cookieDeprecationLabel } = nav;
  if (!cookieDeprecationLabel) {
    return "noapi";
  }
  void (async () => {
    try {
      store(await cookieDeprecationLabel.getValue());
    } catch {
      store("error");
    }
  })();
  return "pending";
};

interface PrerenderedDocument extends Document {
  prerendering?: boolean;
}
const isPrerendered = (page: PrerenderedDocument = document) =>
  page.prerendering === true;
/** Wait until the visitor sees a page that the browser rendered in advance. */
const shown = async (
  signal: AbortSignal,
  page: PrerenderedDocument = document
) => {
  if (isPrerendered(page)) {
    // oxlint-disable-next-line promise/avoid-new -- The browser reports this with an event.
    await new Promise((resolve) => {
      page.addEventListener("prerenderingchange", resolve, {
        once: true,
        signal,
      });
    });
  }
};

/**
 * What hits report about the browser and this page load. Detailed browser hints
 * arrive a moment later, so work that needs them goes through `ready`.
 */
export const environment = (
  signal: AbortSignal,
  nav: LabelledNavigator = navigator
) => {
  const waiting: (() => void)[] = [];
  let hints: Query = {};
  let settled = false;
  const { promise: answered, resolve } = Promise.withResolvers<null>();
  signal.addEventListener("abort", () => resolve(null), { once: true });
  const settle = () => {
    settled = true;
    for (const task of waiting.splice(0)) {
      task();
    }
    resolve(null);
  };
  let label = "";
  label = learnLabel(nav, (learned) => {
    label = learned;
  });
  void (async () => {
    hints = await describeHints();
    if (isPrerendered()) {
      // Events wait for the visitor, but flush() must not.
      resolve(null);
    }
    await shown(signal);
    if (!signal.aborted) {
      settle();
    }
  })();
  return {
    /** Settles when waiting work has run, or cannot run for now. */
    answered,
    frame: isTopWindow(),
    get hints() {
      return hints;
    },
    /** Whether work runs at once. */
    get isReady() {
      return settled;
    },
    get label() {
      return label;
    },
    /** Separates parallel requests of one page. */
    lane: `${Math.floor(Math.random() * 20)}`,
    language: (nav.language || "").toLowerCase(),
    navigation: navigationKind(),
    ready(task: () => void) {
      if (settled) {
        task();
      } else {
        waiting.push(task);
      }
    },
    screen: {
      height: globalThis.screen?.height ?? 0,
      width: globalThis.screen?.width ?? 0,
    },
    /** Run waiting work without hints, because the page is about to close. */
    settle,
    /** Identifies this page load on every hit it sends. */
    startedAt: Date.now(),
  };
};
export type Environment = ReturnType<typeof environment>;

export const sinceNavigation = () => `${Math.round(performance.now())}`;

/** Browsers that block the cookies of googleadservices.com get another address. */
export const usesGoogleHost = () =>
  /Firefox|FxiOS|Edg\/|EdgA\/|EdgiOS\//u.test(navigator.userAgent);
