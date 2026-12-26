import { exposeGlobal } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";

import type { AdConversion, AdNetwork, AdPixel } from "./ads-settings.js";
import { argumentsOf } from "./page.js";
import type { PageCommand, PageQueue } from "./page.js";

type MetaCommand = PageCommand & {
  callMethod?: PageCommand;
  loaded?: boolean;
  push?: PageCommand;
  queue?: PageQueue;
  version?: string;
};
type RedditCommand = PageCommand & {
  callQueue?: PageQueue;
  sendEvent?: PageCommand;
};
type OpenAICommand = PageCommand & { q?: PageQueue };
export interface TikTokInstance {
  track?: (name: string, values: Fields, options: Fields) => void;
}
/** The queue that TikTok's snippet leaves for its pixel. */
export interface TikTokQueue {
  _i?: Record<string, PageQueue & { _u?: string }>;
  _o?: Record<string, Fields>;
  _t?: Record<string, number>;
  grantConsent?: () => void;
  instance: (id: string) => TikTokInstance;
  load?: (id: string, options?: Fields) => void;
  methods?: string[];
  page?: () => void;
  push?: (command: Value[]) => void;
  revokeConsent?: () => void;
}
interface MicrosoftQueue {
  push: PageCommand;
}
/** The names that ad networks use on a page. */
export interface AdsPage {
  /** A mark of HubSpot's script, which starts only one copy on a page. */
  PIXELS_RAN?: boolean;
  TiktokAnalyticsObject?: string;
  UET?: new (options: Fields) => MicrosoftQueue;
  UET_init?: (name: string, options: Fields) => void;
  _fbq?: MetaCommand;
  _linkedin_data_partner_ids?: string[];
  dataLayer?: PageQueue;
  fbq?: MetaCommand;
  oaiq?: OpenAICommand;
  rdt?: RedditCommand;
  ttq?: TikTokQueue;
}
/** A form that a visitor has sent. */
export interface AdSubmission {
  conversionId?: string;
  formGuid?: string;
}
export interface AdDriver {
  consent?: (granted: boolean) => void;
  convert?: (conversion: AdConversion, submission: AdSubmission) => void;
  /** The network keeps no switch, so that only a new page can stop it. */
  needsReload?: boolean;
  /** Give the network the pixels of the account. Reports false to try again later. */
  start: (pixels: AdPixel[], visitorId?: string) => boolean;
  visitor?: (id: string) => void;
}
export interface AdsContext {
  /** Take the queue of a network over. Without it, nothing reads the queues. */
  open: (network: AdNetwork, pixels: AdPixel[]) => Promise<void>;
  page: AdsPage;
  signal: AbortSignal;
}

const pascalCase = (value = "") =>
  value
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join("");
const grantOf = (granted: boolean) => (granted ? "granted" : "denied");
const tiktokMethods = [
  "page",
  "track",
  "identify",
  "instances",
  "debug",
  "on",
  "off",
  "once",
  "ready",
  "alias",
  "group",
  "enableCookie",
  "disableCookie",
  "holdConsent",
  "revokeConsent",
  "grantConsent",
];
/** OpenAI wants the kind of data with every event. */
const openAITypes = new Map([
  ["appointment_scheduled", "customer_action"],
  ["checkout_started", "contents"],
  ["contents_viewed", "contents"],
  ["custom", "custom"],
  ["items_added", "contents"],
  ["lead_created", "customer_action"],
  ["order_created", "contents"],
  ["page_viewed", "contents"],
  ["registration_completed", "customer_action"],
  ["subscription_created", "plan_enrollment"],
  ["trial_started", "plan_enrollment"],
]);

const meta = ({ open, page, signal }: AdsContext): AdDriver => ({
  consent: (granted) => page.fbq?.("consent", granted ? "grant" : "revoke"),
  convert({ eventCategory }, { conversionId }) {
    page.fbq?.(
      "track",
      pascalCase(eventCategory),
      {},
      { eventID: conversionId }
    );
  },
  start(pixels, visitorId) {
    if (!visitorId) {
      return false;
    }
    if (!page.fbq) {
      const queue: PageQueue = [];
      const command: MetaCommand = (...values) => {
        if (command.callMethod) {
          command.callMethod(...values);
        } else {
          queue.push(argumentsOf(...values));
        }
      };
      command.push = command;
      command.loaded = true;
      command.version = "2.0";
      command.queue = queue;
      const removals = [exposeGlobal(page, "fbq", command)];
      if (!page._fbq) {
        removals.push(exposeGlobal(page, "_fbq", command));
      }
      signal.addEventListener("abort", () => {
        for (const remove of removals) {
          remove();
        }
      });
      void open("FACEBOOK", pixels);
    }
    for (const { limitedDataUseEnabled, pixelId } of pixels) {
      if (limitedDataUseEnabled) {
        page.fbq?.("dataProcessingOptions", ["LDU"], 0, 0);
      }
      page.fbq?.("init", pixelId, { external_id: visitorId });
      page.fbq?.("set", "agent", "hubspot", pixelId);
    }
    page.fbq?.("track", "PageView");
    return true;
  },
});
const google = ({ open, page }: AdsContext): AdDriver => {
  const command = (...values: Value[]) => {
    page.dataLayer ??= [];
    page.dataLayer.push(argumentsOf(...values));
  };
  return {
    consent(granted) {
      const grant = grantOf(granted);
      command("consent", "update", {
        ad_storage: grant,
        analytics_storage: grant,
      });
    },
    convert({ conversionLabel, pixelId }, { conversionId }) {
      if (conversionLabel !== null) {
        command("event", "conversion", {
          send_to: `AW-${pixelId}/${conversionLabel}`,
          transaction_id: conversionId,
        });
      }
    },
    start(pixels) {
      command("js", new Date());
      command("set", "developer_id.dZTQ1Zm", true);
      for (const { pixelId } of pixels) {
        command("config", `AW-${pixelId}`);
      }
      void open("ADWORDS", pixels);
      return true;
    },
  };
};
const linkedIn = ({ open, page }: AdsContext): AdDriver => ({
  needsReload: true,
  start(pixels) {
    page._linkedin_data_partner_ids ??= [];
    page._linkedin_data_partner_ids.push(
      ...pixels.map(({ pixelId }) => pixelId)
    );
    void open("LINKEDIN", pixels);
    return true;
  },
});
const defer = (target: PageQueue) => {
  for (const method of tiktokMethods) {
    Object.defineProperty(target, method, {
      configurable: true,
      enumerable: true,
      value: (...values: Value[]) => target.push([method, ...values]),
      writable: true,
    });
  }
};
const tikTokQueue = () => {
  const queue: PageQueue = [];
  defer(queue);
  const state: Required<Pick<TikTokQueue, "_i" | "_o" | "_t">> = {
    _i: {},
    _o: {},
    _t: {},
  };
  const more = {
    ...state,
    instance(id: string) {
      const target = state._i[id] ?? [];
      defer(target);
      return target;
    },
    load(id: string, options: Fields = {}) {
      state._i[id] = Object.assign([], {
        _u: "https://analytics.tiktok.com/i18n/pixel/events.js",
      });
      state._t[id] = Date.now();
      state._o[id] = options;
    },
    methods: tiktokMethods,
  };
  // SAFETY: `defer` has added every method of the list to the queue.
  return Object.assign(queue, more) as TikTokQueue;
};
const tikTok = ({ open, page, signal }: AdsContext): AdDriver => ({
  consent(granted) {
    if (granted) {
      page.ttq?.grantConsent?.();
    } else {
      page.ttq?.revokeConsent?.();
    }
  },
  convert({ eventCategory, pixelInitializer = "" }, { conversionId }) {
    if (conversionId && eventCategory) {
      page.ttq
        ?.instance(pixelInitializer)
        .track?.(pascalCase(eventCategory), {}, { event_id: conversionId });
    }
  },
  start(pixels) {
    if (!page.ttq) {
      const removals = [
        exposeGlobal(page, "TiktokAnalyticsObject", "ttq"),
        exposeGlobal(page, "ttq", tikTokQueue()),
      ];
      signal.addEventListener("abort", () => {
        for (const remove of removals) {
          remove();
        }
      });
    }
    for (const { limitedDataUseEnabled, pixelInitializer } of pixels) {
      if (limitedDataUseEnabled) {
        page.ttq?.load?.(pixelInitializer, { limited_data_use: true });
      } else {
        page.ttq?.load?.(pixelInitializer);
      }
    }
    page.ttq?.page?.();
    void open("TIKTOK", pixels);
    return true;
  },
});
const microsoft = ({ open, page, signal }: AdsContext): AdDriver => {
  // SAFETY: Microsoft's tag keeps one queue per pixel under a name with its ID.
  const queues = page as Record<string, MicrosoftQueue | undefined>;
  const names = new Map<string, string>();
  let isReady = false;
  let storage: "denied" | "granted" = "granted";
  let visitorId: string | undefined;
  const tellAll = (...values: Value[]) => {
    if (isReady) {
      for (const name of names.values()) {
        queues[name]?.push(...values);
      }
    }
  };
  const begin = async (pixels: AdPixel[]) => {
    await open("BING", pixels);
    if (signal.aborted) {
      return;
    }
    for (const [ti, name] of names) {
      const options: Fields = { enableAutoSpaTracking: true, ti };
      if (page.UET_init) {
        page.UET_init(name, options);
      } else if (page.UET) {
        const waiting = queues[name];
        queues[name] = new page.UET({
          ...options,
          q: Array.isArray(waiting) ? waiting : [],
        });
      }
      queues[name]?.push("consent", "update", { ad_storage: storage });
      if (visitorId) {
        queues[name]?.push("set", { vid: visitorId });
      }
      queues[name]?.push("pageLoad");
    }
    isReady = true;
  };
  return {
    consent(granted) {
      storage = grantOf(granted);
      tellAll("consent", "update", { ad_storage: storage });
    },
    convert({ hubSpotFormId, pixelInitializer = "" }, { conversionId }) {
      queues[names.get(pixelInitializer) ?? ""]?.push(
        "event",
        `hs_form_${hubSpotFormId}`,
        { event_id: conversionId }
      );
    },
    start(pixels, id) {
      visitorId = id;
      const ids = new Set(
        pixels.map(({ pixelInitializer }) => pixelInitializer)
      );
      for (const pixel of ids) {
        const name = names.size === 0 ? "uetq" : `uetq_${pixel}`;
        names.set(pixel, name);
        const waiting: Value[] = [];
        queues[name] ??= waiting;
      }
      void begin(pixels);
      return true;
    },
    visitor(id) {
      visitorId = id;
      tellAll("set", { vid: id });
    },
  };
};
const openAI = ({ open, page, signal }: AdsContext): AdDriver => ({
  consent: (granted) => page.oaiq?.("consent", granted),
  convert(
    { conversionLabel, eventCategory = "", pixelInitializer },
    { conversionId }
  ) {
    const type = openAITypes.get(eventCategory);
    const isCustom = eventCategory === "custom";
    if (conversionId && type && (!isCustom || conversionLabel)) {
      const options: Fields = { event_id: conversionId };
      if (isCustom) {
        options.custom_event_name = conversionLabel;
      }
      page.oaiq?.(
        "measureSingle",
        pixelInitializer,
        eventCategory,
        { type },
        options
      );
    }
  },
  start(pixels) {
    if (!page.oaiq) {
      const queue: PageQueue = [];
      const command: OpenAICommand = (...values) => {
        queue.push(argumentsOf(...values));
      };
      command.q = queue;
      signal.addEventListener("abort", exposeGlobal(page, "oaiq", command));
      void open("CHATGPT", pixels);
    }
    for (const { pixelInitializer } of pixels) {
      page.oaiq?.("init", { pixelId: pixelInitializer });
    }
    return true;
  },
});
const reddit = ({ open, page, signal }: AdsContext): AdDriver => ({
  convert({ eventCategory }, { conversionId }) {
    if (conversionId && eventCategory) {
      page.rdt?.("track", pascalCase(eventCategory), { conversionId });
    }
  },
  needsReload: true,
  start(pixels, visitorId) {
    const [pixel] = pixels;
    if (!visitorId || !pixel) {
      return false;
    }
    if (!page.rdt) {
      const queue: PageQueue = [];
      const command: RedditCommand = (...values) => {
        if (command.sendEvent) {
          command.sendEvent(...values);
        } else {
          queue.push(argumentsOf(...values));
        }
      };
      command.callQueue = queue;
      signal.addEventListener("abort", exposeGlobal(page, "rdt", command));
      void open("REDDIT", pixels);
    }
    const options: Fields = { externalId: visitorId, partner: "HUBSPOT" };
    if (pixel.limitedDataUseEnabled) {
      options.dpm = "LDU";
    }
    page.rdt?.("init", pixel.pixelId, options);
    page.rdt?.("track", "PageVisit");
    return true;
  },
});

/** Prepare the queues of every ad network that HubSpot supports. */
export const adDrivers = (
  context: AdsContext
): Record<AdNetwork, AdDriver> => ({
  ADWORDS: google(context),
  BING: microsoft(context),
  CHATGPT: openAI(context),
  FACEBOOK: meta(context),
  LINKEDIN: linkedIn(context),
  REDDIT: reddit(context),
  TIKTOK: tikTok(context),
});
