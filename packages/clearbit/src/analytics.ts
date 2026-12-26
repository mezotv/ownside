import { isCallable } from "@ownside/core/callable";
import { later, pendingWork } from "@ownside/core/client";
import { writeStorage } from "@ownside/core/storage";
import {
  copyValue,
  fieldsOf,
  isFields,
  isText,
  parseFields,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { forgetRecords, startDelivery, version } from "./delivery.js";
import { createEmitter } from "./emitter.js";
import type { Detail, Listener } from "./emitter.js";
import { buildEvent, ClearbitEvent } from "./event.js";
import type { EventType } from "./event.js";
import { createGroup, createUser } from "./identity.js";
import type { ClearbitIdentity, ClearbitUser } from "./identity.js";
import { trackForms, trackLinks } from "./links.js";
import type { Elements, EventFields, EventName } from "./links.js";
import { describePage, parseQuery, withPrefix } from "./page.js";
import type {
  DeliverySettings,
  InitializeOptions,
  Settings,
} from "./settings.js";
import { browserStores, forgetStored, temporaryStores } from "./stores.js";

export type Callback = () => void;
/** The last argument can be a callback, and arguments before it can be left out. */
export type Argument = Callback | Fields | null | undefined;
export type NameArgument = Argument | string;
type Id = number | string | null | undefined;

/** Local code for another tool that receives the same events. */
export interface ClearbitIntegration {
  alias?: (event: ClearbitEvent) => void;
  group?: (event: ClearbitEvent) => void;
  identify?: (event: ClearbitEvent) => void;
  initialize?: () => void;
  name: string;
  /** Present on integrations that become ready later. They then emit "ready". */
  once?: (name: "ready", listener: Callback) => void;
  page?: (event: ClearbitEvent) => void;
  track?: (event: ClearbitEvent) => void;
}
export interface IntegrationConstructor {
  new (options: Fields): ClearbitIntegration;
  prototype: { name: string };
}

/** The object behind `window.clearbit`. */
export interface ClearbitAnalytics {
  VERSION: string;
  add: (integration: ClearbitIntegration) => ClearbitAnalytics;
  addEventListener: (name: string, listener: Listener) => ClearbitAnalytics;
  addIntegration: (Integration: IntegrationConstructor) => ClearbitAnalytics;
  alias: (
    to: Id,
    from?: NameArgument,
    options?: Argument,
    done?: Callback
  ) => ClearbitAnalytics;
  debug: (name?: string | false) => void;
  emit: (name: string, ...details: Detail[]) => ClearbitAnalytics;
  group: {
    (): ClearbitIdentity;
    (
      id: Fields | Id,
      traits?: Argument,
      options?: Argument,
      done?: Callback
    ): ClearbitAnalytics;
  };
  hasListeners: (name: string) => boolean;
  identify: (
    id?: Fields | Id,
    traits?: Argument,
    options?: Argument,
    done?: Callback
  ) => ClearbitAnalytics;
  init: (settings?: Settings, options?: InitializeOptions) => ClearbitAnalytics;
  initialize: (
    settings?: Settings,
    options?: InitializeOptions
  ) => ClearbitAnalytics;
  readonly initialized: boolean;
  listeners: (name: string) => Listener[];
  noConflict: () => ClearbitAnalytics;
  normalize: (message: Fields) => Fields;
  off: (name?: string, listener?: Listener) => ClearbitAnalytics;
  on: (name: string, listener: Listener) => ClearbitAnalytics;
  once: (name: string, listener: Listener) => ClearbitAnalytics;
  page: (
    category?: NameArgument,
    name?: NameArgument,
    properties?: Argument,
    options?: Argument,
    done?: Callback
  ) => ClearbitAnalytics;
  pageview: (path?: string) => ClearbitAnalytics;
  /** Run a queued call, given as a list with the method's name first. */
  push: (call: [string, ...Argument[]]) => void;
  ready: (listener: Callback) => ClearbitAnalytics;
  removeAllListeners: (name?: string) => ClearbitAnalytics;
  removeEventListener: (name: string, listener: Listener) => ClearbitAnalytics;
  removeListener: (name: string, listener: Listener) => ClearbitAnalytics;
  reset: () => void;
  setAnonymousId: (id: string) => ClearbitAnalytics;
  /** Milliseconds between an event and its callback. Defaults to 300. */
  timeout: (delay: number) => void;
  track: (
    event: string,
    properties?: Argument,
    options?: Argument,
    done?: Callback
  ) => ClearbitAnalytics;
  trackClick: ClearbitAnalytics["trackLink"];
  trackForm: (
    forms: Elements<HTMLFormElement>,
    event: EventName<HTMLFormElement>,
    properties?: EventFields<HTMLFormElement>
  ) => ClearbitAnalytics;
  trackLink: (
    links: Elements<Element>,
    event: EventName<Element>,
    properties?: EventFields<Element>
  ) => ClearbitAnalytics;
  trackSubmit: ClearbitAnalytics["trackForm"];
  use: (plugin: (analytics: ClearbitAnalytics) => void) => ClearbitAnalytics;
  user: () => ClearbitUser;
}

const storedNames = [
  // The cookie of Clearbit's server holds the same visitor ID.
  "_cb",
  "cb_anonymous_id",
  "cb_group_id",
  "cb_group_properties",
  "cb_user",
  "cb_user_id",
  "cb_user_traits",
];

/** Separate the callback from the data. Whatever follows it becomes null. */
const splitCallback = (details: NameArgument[]) => {
  const index = details.findIndex((detail) => isCallable(detail));
  const found = details[index];
  return {
    done: isCallable(found) ? found : undefined,
    values: details.map((detail, position): Value =>
      isCallable(detail) || (index !== -1 && position > index) ? null : detail
    ),
  };
};

/** Work out which of the optional arguments of page() are present. */
const parsePage = (details: Value[]) => {
  let [category, name, properties, options] = details;
  if (isFields(category)) {
    options = name;
    properties = category;
    category = null;
    name = null;
  }
  if (isFields(name)) {
    options = properties;
    properties = name;
    name = null;
  }
  if (isText(category) && !isText(name)) {
    name = category;
    category = null;
  }
  return { category, name, options: fieldsOf(options), properties };
};

export interface AnalyticsOptions {
  delivery: DeliverySettings;
  initialize: InitializeOptions;
  integrations: ClearbitIntegration[];
  /** Give the name `window.clearbit` back to its previous owner. */
  noConflict: () => void;
}

/** Create the client. It ignores every call until `begin` runs, and after its signal aborts. */
export const createAnalytics = ({
  delivery,
  initialize,
  integrations,
  noConflict,
}: AnalyticsOptions) => {
  const work = pendingWork();
  const emitter = createEmitter();
  const constructors = new Map<string, IntegrationConstructor>();
  const installed = new Map<string, ClearbitIntegration>();
  let collector: DeliverySettings | undefined;
  let deliveries: ((event: ClearbitEvent) => void)[] = [];
  let stores = temporaryStores();
  let lifetime = AbortSignal.abort();
  let options: InitializeOptions = {};
  let isInitialized = false;
  let isReady = false;
  let callbackDelay = 300;
  const group = createGroup(() => stores);
  const user = createUser(() => stores);

  const names = () => [
    "Clearbit",
    ...[...installed.keys()].filter((name) => name !== "Clearbit"),
  ];
  const afterwards = (task?: Callback) => {
    if (task) {
      later(lifetime, callbackDelay, task);
    }
  };
  /** Add the visitor's own ID, or adopt the one that the call names. */
  const withVisitor = (event: Fields): Fields => {
    const { anonymousId } = event;
    if (anonymousId) {
      user.anonymousId(String(anonymousId));
    }
    return { ...event, anonymousId: user.anonymousId() };
  };
  /** Follow a link or submit a form that the page holds back, at the latest when work ends. */
  const release = (task: Callback) => {
    const settled = new AbortController();
    const finish = () => {
      settled.abort();
      task();
    };
    if (lifetime.aborted) {
      finish();
      return;
    }
    later(settled.signal, callbackDelay, finish);
    lifetime.addEventListener("abort", finish, {
      once: true,
      signal: settled.signal,
    });
  };
  const build = (fields: Fields, given: Value) =>
    withVisitor(buildEvent(fields, given, names()));
  const send = (type: EventType, fields: Fields) => {
    const event = new ClearbitEvent(type, fields);
    // Clearbit itself receives every event, whatever the event's options say.
    for (const deliver of deliveries) {
      deliver(event);
    }
    emitter.emit("invoke", event);
    for (const [name, integration] of installed) {
      if (event.enabled(name)) {
        try {
          integration[type]?.(event);
        } catch {
          // An integration must not stop the others.
        }
      }
    }
  };
  /** Run a call only while permission lasts. */
  const whileActive = (task: () => void) => {
    if (!lifetime.aborted) {
      task();
    }
  };

  const identify = (id: Value, traits?: Value, given?: Value) => {
    const [name, more, settings] = isFields(id)
      ? [user.id(), id, traits]
      : [id, traits, given];
    user.identify(name, fieldsOf(more));
    send(
      "identify",
      build({ traits: user.traits(), userId: user.id() }, settings)
    );
    emitter.emit("identify", name, more, settings);
  };
  const identifyGroup = (id: Value, traits: Value, given: Value) => {
    const [name, more, settings] = isFields(id)
      ? [group.id(), id, traits]
      : [id, traits, given];
    group.identify(name, fieldsOf(more));
    send(
      "group",
      build({ groupId: group.id(), traits: group.traits() }, settings)
    );
    emitter.emit("group", name, more, settings);
  };
  const track = (event: string, properties: Value, given?: Value) => {
    const plan = options.plan?.track?.[event];
    if (plan?.enabled === false) {
      return;
    }
    const message = build({ event, properties }, given);
    message.integrations = {
      ...plan?.integrations,
      ...fieldsOf(message.integrations),
    };
    send("track", message);
    emitter.emit("track", event, properties, given);
  };
  const page = (details: Value[]) => {
    const { category, name, options: given, properties } = parsePage(details);
    const defaults = describePage();
    const fields: Fields = {
      ...defaults,
      ...fieldsOf(copyValue(properties)),
    };
    if (name) {
      fields.name = name;
    }
    if (category) {
      fields.category = category;
    }
    const overrides = Object.fromEntries(
      Object.keys(defaults).map((key) => [key, fields[key]])
    );
    const settings = {
      ...given,
      context: { ...fieldsOf(given.context), page: overrides },
    };
    send("page", build({ category, name, properties: fields }, settings));
    emitter.emit("page", category, name, fields, settings);
  };
  const alias = (to: Value, from: Value, given: Value) => {
    const [previousId, settings] = isFields(from)
      ? [null, from]
      : [from, given];
    send("alias", build({ previousId, userId: to }, settings));
    emitter.emit("alias", to, previousId, settings);
  };
  const applyQuery = () => {
    const query = parseQuery(location.search);
    const id = query.get("cb_uid");
    const event = query.get("cb_event");
    const anonymousId = query.get("cb_aid");
    if (id) {
      identify(id, withPrefix(query, "cb_trait_"));
    }
    if (event) {
      track(event, withPrefix(query, "cb_prop_"));
    }
    if (anonymousId) {
      user.anonymousId(anonymousId);
    }
  };

  const install = (settings: Settings) => {
    for (const [name, Integration] of constructors) {
      const { [name]: own } = settings;
      if (own) {
        const integration = new Integration(
          parseFields(JSON.stringify(own)) ?? {}
        );
        installed.set(integration.name, integration);
      }
    }
  };
  const startIntegrations = () => {
    const waiting = new Set([...installed.values()].filter(({ once }) => once));
    const finish = (integration?: ClearbitIntegration) => {
      if (integration) {
        waiting.delete(integration);
      }
      if (!waiting.size && !isReady) {
        isReady = true;
        emitter.emit("ready");
      }
    };
    for (const integration of installed.values()) {
      integration.once?.("ready", () => finish(integration));
      integration.initialize?.();
    }
    finish();
  };
  const start = (settings: Settings, next: InitializeOptions) => {
    options = next;
    stores = browserStores(next);
    user.options(next.user);
    group.options(next.group);
    isReady = false;
    install(settings);
    user.load();
    group.load();
    collector = settings.Clearbit ?? collector;
    if (collector) {
      // Every call of initialize() adds a delivery, as it does in the original.
      deliveries.push(
        startDelivery(lifetime, collector, {
          bundled: () => [...new Set(["Clearbit", ...constructors.keys()])],
          identify: (traits) => identify(traits),
          track: work.track,
          user,
        })
      );
    }
    startIntegrations();
    isInitialized = true;
    if (next.initialPageview) {
      page([]);
    }
    applyQuery();
    emitter.emit("initialize", settings, next);
  };

  const linkContext = () => ({
    afterwards: release,
    signal: lifetime,
    track,
  });
  const initializeAgain = (
    settings: Settings = {},
    next: InitializeOptions = {}
  ) => whileActive(() => start(settings, next));
  const links = (
    elements: Elements<Element>,
    event: EventName<Element>,
    properties?: EventFields<Element>
  ) =>
    whileActive(() => trackLinks(elements, event, properties, linkContext()));
  const forms = (
    elements: Elements<HTMLFormElement>,
    event: EventName<HTMLFormElement>,
    properties?: EventFields<HTMLFormElement>
  ) =>
    whileActive(() => trackForms(elements, event, properties, linkContext()));

  const withCallback = (
    details: NameArgument[],
    task: (values: Value[]) => void
  ) =>
    whileActive(() => {
      const { done, values } = splitCallback(details);
      task(values);
      afterwards(done);
    });

  const analytics: ClearbitAnalytics = {
    VERSION: version,
    add(integration) {
      installed.set(integration.name, integration);
      return analytics;
    },
    addEventListener(name, listener) {
      emitter.on(name, listener);
      return analytics;
    },
    addIntegration(Integration) {
      const { name } = Integration.prototype;
      if (!name) {
        throw new TypeError("attempted to add an invalid integration");
      }
      constructors.set(name, Integration);
      return analytics;
    },
    alias(to, ...details) {
      withCallback(details, ([from, given]) => alias(to, from, given));
      return analytics;
    },
    debug: (name = "*") =>
      whileActive(() => {
        writeStorage("localStorage", "debug", name ? `clearbit:${name}` : "");
      }),
    emit(name, ...details) {
      emitter.emit(name, ...details);
      return analytics;
    },
    // SAFETY: Only a call without arguments returns the group itself, as the overloads say.
    group: ((...details: [] | [Fields | Id, ...Argument[]]) => {
      const [id, ...others] = details;
      if (!details.length) {
        return group;
      }
      withCallback(others, ([traits, given]) =>
        identifyGroup(id, traits, given)
      );
      return analytics;
    }) as ClearbitAnalytics["group"],
    hasListeners: (name) => emitter.listeners(name).length > 0,
    identify(id, ...details) {
      withCallback(details, ([traits, given]) => identify(id, traits, given));
      return analytics;
    },
    init(settings, next) {
      initializeAgain(settings, next);
      return analytics;
    },
    initialize(settings, next) {
      initializeAgain(settings, next);
      return analytics;
    },
    get initialized() {
      return isInitialized;
    },
    listeners: emitter.listeners,
    noConflict() {
      noConflict();
      return analytics;
    },
    normalize: ({ options: given, ...message }) => build(message, given),
    off(name, listener) {
      emitter.off(name, listener);
      return analytics;
    },
    on(name, listener) {
      emitter.on(name, listener);
      return analytics;
    },
    once(name, listener) {
      emitter.once(name, listener);
      return analytics;
    },
    page(category, ...details) {
      // Clearbit ignores a callback in the first place.
      const first = isCallable(category) ? undefined : category;
      withCallback(details, (values) => page([first, ...values]));
      return analytics;
    },
    pageview: (path) => analytics.page(path ? { path } : {}),
    push([name, ...details]) {
      const method = Object.entries(analytics).find(
        ([key]) => key === name
      )?.[1];
      if (isCallable(method)) {
        // SAFETY: A queued call carries the arguments of the method that it names.
        (method as (...values: Argument[]) => void)(...details);
      }
    },
    ready(listener) {
      if (isCallable(listener)) {
        if (isReady) {
          queueMicrotask(listener);
        } else {
          emitter.once("ready", listener);
        }
      }
      return analytics;
    },
    removeAllListeners(name) {
      emitter.off(name);
      return analytics;
    },
    removeEventListener(name, listener) {
      emitter.off(name, listener);
      return analytics;
    },
    removeListener(name, listener) {
      emitter.off(name, listener);
      return analytics;
    },
    reset: () =>
      whileActive(() => {
        user.logout();
        group.logout();
      }),
    setAnonymousId(id) {
      whileActive(() => user.anonymousId(id));
      return analytics;
    },
    timeout(delay) {
      callbackDelay = delay;
    },
    track(event, ...details) {
      withCallback(details, ([fields, given]) => track(event, fields, given));
      return analytics;
    },
    trackClick(elements, event, properties) {
      links(elements, event, properties);
      return analytics;
    },
    trackForm(elements, event, properties) {
      forms(elements, event, properties);
      return analytics;
    },
    trackLink(elements, event, properties) {
      links(elements, event, properties);
      return analytics;
    },
    trackSubmit(elements, event, properties) {
      forms(elements, event, properties);
      return analytics;
    },
    use(plugin) {
      plugin(analytics);
      return analytics;
    },
    user: () => user,
  };
  for (const integration of integrations) {
    analytics.add(integration);
  }
  return {
    analytics,
    begin(signal: AbortSignal) {
      lifetime = signal;
      signal.addEventListener(
        "abort",
        () => {
          deliveries = [];
          isReady = false;
          stores = temporaryStores();
        },
        { once: true }
      );
      start({ Clearbit: delivery }, initialize);
    },
    /** Delete everything that this package stored. Call it before the signal aborts. */
    forget() {
      user.logout();
      group.logout();
      stores.ids.remove("cb_anonymous_id");
      // Without permission the stores above are temporary, so look for earlier visits too.
      for (const settings of [initialize, options]) {
        const chosen = [settings.user, settings.group].flatMap((identity) => [
          identity?.cookie?.key,
          identity?.cookie?.oldKey,
          identity?.localStorage?.key,
        ]);
        forgetStored([...storedNames, ...chosen.filter(isText)], settings);
      }
      forgetRecords();
    },
    settled: work.settled,
  };
};
