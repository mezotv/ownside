import type { Fields, Value } from "@ownside/core/values";

import type { Interaction } from "./campaigns.js";
import type {
  ContentItem,
  ProductPatch,
  UpdateOptions,
} from "./catalog-updates.js";
import type { StockOutItem, CatalogOptions } from "./catalog.js";
import { createEureka, rememberCartProduct } from "./eureka.js";
import type { Eureka } from "./eureka.js";
import type { InsiderEvent } from "./events-api.js";
import type { InsiderObject } from "./insider-object.js";
import type { SystemRules } from "./system-rules.js";
import type { Tag } from "./tag.js";
import { hashText } from "./text.js";

type Listener = (event: Event, detail?: Value) => void;
/** The part of `window.Insider` that code on the page can use. */
export interface InsiderPage {
  readonly browser: {
    isDesktop: () => boolean;
    isMobile: () => boolean;
    isTablet: () => boolean;
    readonly name: string;
  };
  readonly catalog: {
    patch: (items: ProductPatch[], options?: UpdateOptions) => boolean;
    stockOut: (items: StockOutItem[], options?: CatalogOptions) => boolean;
  };
  readonly content: {
    upsert: (items: ContentItem[], options?: UpdateOptions) => boolean;
  };
  /** Insider's search. */
  readonly eureka: Eureka;
  readonly eventManager: {
    dispatch: (name: string, detail?: Value) => void;
    off: (name: string) => void;
    /** Listen for one of Insider's events, for example "log:sent". */
    once: (name: string, listener: Listener) => void;
  };
  readonly fns: { hash: (text: string) => number };
  readonly generateTime: number;
  readonly campaignHistory: {
    all: () => Value;
    sum: (ids: string[], interaction: Interaction) => number;
    sumByBuilderId: (
      builder: number | string,
      interaction: Interaction
    ) => number;
  };
  /** The visitor's Insider ID. */
  getUserId: () => string | null;
  getUserSession: () => string | null;
  readonly initialized: boolean;
  /** What the queue collected. */
  insiderObject: InsiderObject | undefined;
  readonly partner: { name: string; partnerId: number };
  readonly rules: { call: (id: number | string) => boolean };
  sendUserAttributes: (attributes: Fields) => void;
  /** Helpers for the rules of campaigns. */
  readonly targetingModules: {
    checkCondition: (name: string) => boolean;
    /** Whether the visitor is about to leave. */
    isBounced: () => boolean;
    responsiveUserBounced: () => boolean;
  };
  readonly storage: {
    get: (name: string) => Value;
    remove: (name: string) => void;
    set: (entry: { expires?: number; name: string; value: Value }) => void;
  };
  readonly systemRules: { call: (name: keyof SystemRules) => Value };
  /** Add events to the visitor's profile. */
  /** Add events to the visitor's profile. The original ignores the first value. */
  track: (kind: string, events: InsiderEvent[]) => void;
  readonly utils: {
    /** Call `setCategory` when the product of this page goes into the cart. */
    readonly product: { setCategory: () => void };
  };
}

/** Insider's names end with a part that only tells listeners apart. */
const eventOf = (name: string) => name.split(".")[0] ?? name;

const readRule = (tag: Tag, name: keyof SystemRules): Value =>
  tag.running?.site.rules(name) ?? null;

/** Create the object that pages know as `window.Insider`. */
export const createPage = (
  tag: Tag,
  options: {
    collected: { value: InsiderObject | undefined };
    generateTime: number;
    partner: { pId: number; pName: string };
    /** Aborts when the page API goes away. */
    signal: AbortSignal;
  }
): InsiderPage => {
  const site = () => tag.running?.site;
  const listeners = new Map<string, AbortController>();
  const manager: InsiderPage["eventManager"] = {
    dispatch: (name, detail) => site()?.bus.dispatch(name, detail),
    off(name) {
      listeners.get(name)?.abort();
      listeners.delete(name);
    },
    once(name, listener) {
      // Insider keeps the first listener of a name.
      if (listeners.has(name)) {
        return;
      }
      const controller = new AbortController();
      listeners.set(name, controller);
      document.addEventListener(
        eventOf(name),
        (event) => {
          if (site() && event instanceof CustomEvent) {
            listener(event, event.detail);
          }
        },
        { signal: AbortSignal.any([controller.signal, options.signal]) }
      );
    },
  };
  const isLeaving = () => tag.running?.cycle.runner.triggers.isLeaving ?? false;
  const isPlatform = (platform: string) => () =>
    site()?.device.platform === platform;
  return {
    browser: {
      isDesktop: isPlatform("web"),
      isMobile: isPlatform("mobile"),
      isTablet: isPlatform("tablet"),
      get name() {
        return site()?.device.name ?? "";
      },
    },
    campaignHistory: {
      all: () => ({ ...site()?.history.all() }),
      sum: (ids, interaction) => site()?.history.sum(ids, interaction) ?? 0,
      sumByBuilderId: (builder, interaction) =>
        site()?.history.sumByBuilder(builder, interaction) ?? 0,
    },
    catalog: {
      patch: (items, settings) => {
        tag.whenRunning(({ cycle }) => cycle.updates.patch(items, settings));
        return Array.isArray(items) && items.length > 0;
      },
      stockOut: (items, settings) => {
        tag.whenRunning(({ cycle }) => cycle.catalog.stockOut(items, settings));
        return Array.isArray(items) && items.length > 0;
      },
    },
    content: {
      upsert: (items, settings) => {
        tag.whenRunning(({ cycle }) => cycle.updates.upsert(items, settings));
        return Array.isArray(items) && items.length > 0;
      },
    },
    eureka: createEureka(tag),
    eventManager: manager,
    fns: { hash: hashText },
    generateTime: options.generateTime,
    getUserId: () => {
      const running = site();
      return running?.flow.essentialOnly
        ? running.visitor.ensure()
        : (running?.visitor.get() ?? null);
    },
    getUserSession: () => site()?.session.id ?? null,
    get initialized() {
      return tag.running !== undefined;
    },
    get insiderObject() {
      return options.collected.value;
    },
    set insiderObject(value) {
      options.collected.value = value;
    },
    partner: { name: options.partner.pName, partnerId: options.partner.pId },
    rules: {
      call: (id) => tag.running?.cycle.campaignRules.test(id) ?? false,
    },
    sendUserAttributes: (attributes) =>
      tag.running?.cycle.profile.sendAttributes(attributes),
    storage: {
      get: (name) => site()?.store.get(name) ?? null,
      remove: (name) => site()?.store.remove(name),
      set: ({ expires, name, value }) =>
        site()?.store.set(name, value, { expires }),
    },
    systemRules: { call: (name) => readRule(tag, name) },
    targetingModules: {
      checkCondition: (name) =>
        tag.running?.cycle.runner.triggers.checkCondition(name) ?? false,
      isBounced: isLeaving,
      responsiveUserBounced: isLeaving,
    },
    track: (_kind, events) =>
      tag.whenRunning(({ cycle }) => cycle.events.sendAlways(events, true)),
    utils: { product: { setCategory: () => rememberCartProduct(tag) } },
  };
};
