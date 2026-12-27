import { exposeGlobal, installOnce } from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import { isNumber } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type {
  ContentItem,
  ProductPatch,
  UpdateOptions,
} from "./catalog-updates.js";
import type { CatalogOptions, StockOutItem } from "./catalog.js";
import type { InsiderEvent } from "./events-api.js";
import type { ConsentFlow } from "./flow.js";
import { forgetfulGate } from "./forget.js";
import type { InsiderObject } from "./insider-object.js";
import { rememberFailure } from "./page-log.js";
import { createPage } from "./page.js";
import type { InsiderPage } from "./page.js";
import { createQueue, skipReports } from "./queue.js";
import type { InsiderCommand } from "./queue.js";
import type { CoreSettings } from "./settings.js";
import { Tag } from "./tag.js";
import type { TagHost } from "./tag.js";

export type {
  ContentItem,
  ProductPatch,
  UpdateOptions,
} from "./catalog-updates.js";
export type { CatalogOptions, StockOutItem } from "./catalog.js";
export type {
  AnalyticsEvents,
  AttributeChange,
  BehaviorSettings,
  CampaignBuilder,
  CampaignSettings,
  Customization,
  DailyHours,
  OptInSettings,
  SlideChange,
  TabTalkSettings,
  Variation,
} from "./campaign-settings.js";
export type { Eureka } from "./eureka.js";
export { EurekaRequestError } from "./eureka-requests.js";
export type {
  CollectionType,
  EurekaOptions,
  ListingOptions,
} from "./eureka-requests.js";
export type {
  EurekaListPayload,
  EurekaPayload,
  EurekaProduct,
  EurekaProductPayload,
  EurekaValidation,
} from "./eureka-tracking.js";
export type { InsiderEvent } from "./events-api.js";
export type { ConsentFlow } from "./flow.js";
export type { InsiderPage } from "./page.js";
export type { InsiderCommand, QueueEvent, QueueProduct } from "./queue.js";
export type {
  AnalyticsSettings,
  CampaignLists,
  CampaignRule,
  CoreSettings,
  CustomSegment,
  EurekaSettings,
  FeatureSettings,
  InsiderRules,
  MiscSettings,
  PartnerSettings,
  PredictiveSettings,
  PushSettings,
  UserAttribute,
} from "./settings.js";
export type { InsiderProduct, SystemRules } from "./system-rules.js";
export type { RestartCondition, RestartConditions } from "./single-page.js";
export type { PhoneNumbers } from "./templates/phone.js";
export type { WheelSettings } from "./templates/wheels.js";
export type { InsiderUser } from "./user-data.js";

export interface InsiderOptions extends CoreSettings {
  /** Defaults to true. Pass false until the visitor agrees. */
  consent?: boolean;
  /**
   * What the visitor agreed to: 1 for essential features only, 2 for analytics and
   * 3 for everything, which is the default.
   */
  consentFlow?: ConsentFlow;
}

const checkAccount = ({ partner }: CoreSettings) => {
  if (!/^[\w-]+$/u.test(partner.pName)) {
    throw new TypeError("Expected an Insider partner name");
  }
  if (!isNumber(partner.pId)) {
    throw new TypeError("Expected a numeric Insider partner ID");
  }
};

type Entries = Fields[];
interface Collected {
  value: InsiderObject | undefined;
}
/** Connect a tag with the commands that describe the page. */
const connect = (
  options: InsiderOptions,
  host: Omit<TagHost, "queueObject">
) => {
  checkAccount(options);
  const collected: Collected = { value: undefined };
  let hasStarted = false;
  const tag = new Tag(options, {
    ...host,
    queueObject: () => collected.value,
  });
  const queue = createQueue({
    changeCart: (product, isAdded) =>
      tag.whenRunning(({ site }) => {
        const count = isNumber(product.quantity) ? product.quantity : 1;
        const isUnknown = !site.shop.cart.some(
          ({ id }) => String(id) === String(product.id)
        );
        if (!isAdded && isUnknown) {
          rememberFailure(
            site.memory,
            "The product you are trying to remove does not exist in basket.",
            "WARNING"
          );
          return;
        }
        site.cart.change(site.rules.product(product), {
          count,
          increase: isAdded,
        });
      }),
    init(hasCart) {
      hasStarted = true;
      collected.value = { ...queue.object };
      tag.begin(hasCart);
    },
    report: (message, level) => rememberFailure(tag.memory, message, level),
    track: (events) =>
      tag.whenRunning(({ cycle }) => cycle.events.send(events)),
  });
  /** Process what waited. After a renewed consent, a described page starts again. */
  const drain = (commands: Fields[]) => {
    hasStarted = false;
    for (const command of commands) {
      queue.push(command);
    }
    if (!hasStarted && collected.value) {
      tag.begin();
    }
  };
  return { collected, drain, queue, tag };
};

/** Describe visitors and pages to Insider. */
export const createInsider = (options: InsiderOptions) => {
  const entries: Entries = [];
  const { collected, drain, queue, tag } = connect(
    { ...options, partner: { ...options.partner, inioa: true } },
    {
      flow: () => options.consentFlow,
      queue: () => entries,
    }
  );
  const life = new AbortController();
  const page = createPage(tag, {
    collected,
    generateTime: options.generateTime ?? 0,
    partner: options.partner,
    signal: life.signal,
  });
  const pending: InsiderCommand[] = [];
  const add = (command: InsiderCommand) => {
    const entry: Fields = { ...command };
    entries.push(entry);
    return entry;
  };
  const gate = forgetfulGate((signal) => {
    tag.onReady = () => {
      drain(pending.splice(0).map((command) => add(command)));
    };
    signal.addEventListener("abort", () => pending.splice(0), { once: true });
    tag.start(signal);
  });
  if (options.consent !== false) {
    gate.consent(true);
  }
  return {
    consent: gate.consent,
    dispose() {
      gate.dispose();
      life.abort();
    },
    /** Insider's search. */
    eureka: page.eureka,
    flush: () => tag.flush(),
    /** Listen for one of Insider's events, for example "campaign:interaction". */
    on: page.eventManager.once,
    /** Send changes of products to Insider's catalog. */
    patchProducts: (items: ProductPatch[], settings?: UpdateOptions) =>
      page.catalog.patch(items, settings),
    /** Tell Insider that the product of this page went into the cart. */
    productAddedToCart: () => page.utils.product.setCategory(),
    /** Send commands in the format of `window.InsiderQueue`. End with `init`. */
    push(...commands: InsiderCommand[]) {
      for (const command of commands) {
        if (tag.isReady) {
          queue.push(add(command));
        } else if (gate.active) {
          pending.push(command);
        }
      }
    },
    sessionId: () => page.getUserSession(),
    /** Tell Insider that products are sold out. */
    stockOut: (items: StockOutItem[], settings?: CatalogOptions) =>
      page.catalog.stockOut(items, settings),
    /** Add events to the visitor's profile. */
    track: (events: InsiderEvent[]) =>
      tag.whenRunning(({ cycle }) => cycle.events.send(events, true)),
    /** Add or change articles and other contents in Insider's catalog. */
    upsertContent: (items: ContentItem[], settings?: UpdateOptions) =>
      page.content.upsert(items, settings),
    userId: () => page.getUserId(),
  };
};

type Host = Window & {
  Insider?: InsiderPage;
  InsiderQueue?: Entries;
  insiderFlow?: ConsentFlow;
  insider_object?: InsiderObject;
};

const installPage = (host: Host, options: InsiderOptions) => {
  const entriesOf = () =>
    Array.isArray(host.InsiderQueue) ? host.InsiderQueue : undefined;
  const { collected, drain, queue, tag } = connect(options, {
    flow: () => options.consentFlow ?? host.insiderFlow,
    legacyObject: () => host.insider_object,
    queue: entriesOf,
  });
  const life = new AbortController();
  const page = createPage(tag, {
    collected,
    generateTime: options.generateTime ?? 0,
    partner: options.partner,
    signal: life.signal,
  });
  const restore: (() => void)[] = [];
  const gate = forgetfulGate((signal) => tag.start(signal));
  if (tag.waitsForQueue) {
    const entries = entriesOf() ?? [];
    host.InsiderQueue = entries;
    if (options.consent === false) {
      skipReports(entries);
    }
    tag.onReady = () => {
      // A command can add more commands while this runs.
      drain([...entries]);
    };
    entries.push = (...added: Fields[]) => {
      const count = Array.prototype.push.apply(entries, added);
      if (!gate.active) {
        skipReports(added);
      }
      if (tag.isReady) {
        for (const entry of added) {
          queue.push(entry);
        }
      }
      return count;
    };
    restore.push(() => Reflect.deleteProperty(entries, "push"));
  }
  restore.push(exposeGlobal(host, "Insider", page));
  if (options.consent !== false) {
    gate.consent(true);
  }
  return {
    consent(granted: boolean) {
      gate.consent(granted);
      if (!granted && tag.waitsForQueue) {
        // The tag may not have read what came after the grant.
        skipReports(entriesOf() ?? []);
      }
    },
    dispose() {
      gate.dispose();
      life.abort();
      for (const undo of restore) {
        undo();
      }
    },
    flush: () => tag.flush(),
  };
};

const installations = createRegistry<Window, ReturnType<typeof installPage>>();
/** Provide the page API of Insider's `ins.js`. */
export const installInsider = (options: InsiderOptions) =>
  installOnce(installations, window, () => installPage(window, options));
