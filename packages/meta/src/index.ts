import { readContact } from "@ownside/core/automation";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import { copyInput } from "@ownside/core/values";
import { accountClaims } from "@ownside/events/accounts";

import { browser } from "./browser.js";
import { match } from "./matching.js";
import { encode, VERSION } from "./protocol.js";
import type { Event } from "./protocol.js";
import type {
  ClientOptions,
  ClickMatcher,
  MetaRule,
  Command,
  DataProcessing,
  EventData,
  EventOptions,
  MetaOptions,
  MetaRuntime,
  PixelState,
  StandardArguments,
  UserData,
} from "./types.js";

export type * from "./types.js";

type Handler = (state: PixelState) => void;
const processingOptions = (
  options: readonly string[],
  country?: number,
  state?: number
): DataProcessing =>
  country === undefined || state === undefined
    ? { options: [...options] }
    : { country, options: [...options], state };

const isLegacy = (args: Command | [Command]): args is [Command] =>
  args.length === 1 && Array.isArray(args[0]);
const isReport = (
  command: Command
): command is Extract<Command, { 0: `report${string}` }> =>
  String(command[0]).startsWith("report");
// The typed client keeps these while consent is revoked and drops the rest.
const setupCommands = new Set<string>([
  "init",
  "addPixelId",
  "set",
  "optIn",
  "optOut",
  "dataProcessingOptions",
]);
const NUMERIC = /^\d+$/u;
const hasUserData = (data: UserData) =>
  Object.values(data).some((value) => value !== undefined && value !== null);

class Controller {
  readonly scopes: ReadonlyMap<string, Element> | undefined;
  stopSubmits: (() => void) | undefined;
  stopPageHide: (() => void) | undefined;
  readonly pendingSubmits = new Set<URLSearchParams>();
  generation = 0;
  requests = new AbortController();
  readonly rules: readonly MetaRule[];
  readonly automation = new Map<string, boolean>();
  stopClicks: (() => void) | undefined;
  readonly pixels = new Map<string, PixelState>();
  readonly queue: Command[] = [];
  readonly runtime: MetaRuntime;
  readonly handlers = new Set<Handler>();
  readonly seen = new Set<string>();
  readonly reserved = new Set<string>();
  readonly cookies = new Map<string, boolean>();
  defaultCookies: boolean;
  initialized = -1;
  locked: boolean;
  disposed = false;
  processing?: DataProcessing;
  pending: Promise<void> | undefined;
  stop: (() => void) | undefined;
  readonly dropsDenied: boolean;
  readonly keepalive: boolean;
  readonly claims: ReturnType<typeof accountClaims>;
  constructor(options: MetaOptions, dropsDenied: boolean, route: string) {
    this.claims = accountClaims(route);
    this.dropsDenied = dropsDenied;
    this.keepalive = options.keepalive ?? false;
    this.runtime = options.runtime ?? browser;
    this.rules = options.rules ?? [];
    this.scopes = options.matchingScopes;
    const canObserve = options.runtime || typeof window !== "undefined";
    this.disposed = !canObserve;
    if (canObserve && this.rules.some((rule) => rule.trigger === "click")) {
      this.stopClicks = this.runtime.observeClicks?.((matches) =>
        this.applyRules(matches)
      );
    }
    const submits = this.rules.filter((rule) => rule.trigger === "submit");
    if (canObserve && submits.length) {
      this.stopSubmits = this.runtime.observeSubmits?.(submits, (rule) =>
        this.runRule(rule)
      );
      this.stopPageHide = this.runtime.observePageHide?.(() => {
        // Navigation cannot wait for hashing. Claim each pending submit once
        // and send only the event fields that were ready before matching.
        for (const fields of this.pendingSubmits) {
          this.pendingSubmits.delete(fields);
          this.deliver(new URLSearchParams(fields), true);
        }
      });
    }
    this.defaultCookies = options.firstPartyCookies ?? false;
    this.locked = options.consent === "revoke";
    if (!options.disablePushState && canObserve) {
      this.stop = this.runtime.observeNavigation?.(() => {
        if (this.disposed || this.locked || !this.pixels.size) {
          return;
        }
        this.initialized = Date.now();
        this.broadcast({ name: "PageView" }, true);
        this.applyRules();
      });
    }
  }
  destroy() {
    this.disposed = true;
    this.claims.release();
    this.stop?.();
    this.stopClicks?.();
    this.stopSubmits?.();
    this.stopPageHide?.();
    this.pendingSubmits.clear();
    this.reserved.clear();
    this.pixels.clear();
    this.queue.length = 0;
    this.handlers.clear();
  }
  init(id: string, userData?: UserData | null, agent?: string) {
    if (!NUMERIC.test(id)) {
      return;
    }
    const prior = this.pixels.get(id);
    if (prior) {
      if (userData && !hasUserData(prior.userData)) {
        prior.userData = { ...userData };
      }
      return;
    }
    if (this.initialized === -1) {
      this.initialized = Date.now();
    }
    const pixel = {
      agent: agent ?? null,
      eventCount: 0,
      id,
      userData: { ...userData },
    };
    this.pixels.set(id, pixel);
    for (const handler of this.handlers) {
      handler(pixel);
    }
    this.applyRules(undefined, id);
  }
  enabled(pixel: PixelState) {
    return (
      pixel.codeless !== "false" &&
      ["autoConfig", "smartSetup"].every(
        (key) =>
          this.automation.get(key) !== false &&
          this.automation.get(key + pixel.id) !== false
      )
    );
  }
  runRule(rule: MetaRule) {
    const pixel = this.pixels.get(rule.pixelId);
    if (pixel && !this.locked && !this.disposed && this.enabled(pixel)) {
      this.emit(
        pixel,
        { data: rule.data, method: 3, name: rule.event },
        {
          submit: rule.trigger === "submit",
        }
      );
    }
  }
  applyRules(matches?: ClickMatcher, initializedId?: string) {
    if (this.locked || this.disposed || this.rules.length === 0) {
      return;
    }
    for (const rule of this.rules) {
      if (initializedId && rule.pixelId !== initializedId) {
        continue;
      }
      if (
        rule.trigger === "click"
          ? matches?.(rule.selector)
          : rule.trigger === "url" &&
            !matches &&
            new URL(this.runtime.context().url).pathname === rule.pathname
      ) {
        this.runRule(rule);
      }
    }
  }
  formFields(pixel: PixelState): UserData {
    const scope = this.scopes?.get(pixel.id);
    if (
      !scope ||
      !scope.isConnected ||
      !this.enabled(pixel) ||
      this.processing?.options.includes("LDU")
    ) {
      return {};
    }
    const { email, phone } = readContact(scope);
    return { em: email, ph: phone };
  }
  emit(
    pixel: PixelState,
    event: Event,
    {
      submit = false,
      uniqueKey,
    }: {
      submit?: boolean;
      uniqueKey?: string;
    } = {}
  ) {
    // A callback of an earlier pixel can revoke consent.
    if (this.locked || this.disposed) {
      return;
    }
    const fields = encode({
      context: this.runtime.context(),
      event,
      initialized: this.initialized,
      pixel,
      processing: this.processing,
    });
    pixel.eventCount += 1;
    const withCookies = this.cookies.get(pixel.id) ?? this.defaultCookies;
    if (withCookies) {
      for (const [name, value] of Object.entries(
        this.runtime.cookies?.() ?? {}
      )) {
        fields.set(name, value);
      }
    }

    const form = this.formFields(pixel);
    const needsMatch = hasUserData(pixel.userData) || hasUserData(form);
    const finish = () => {
      if (uniqueKey) {
        this.reserved.delete(uniqueKey);
        this.seen.add(uniqueKey);
      }
      this.deliver(fields, submit || this.keepalive);
    };
    if (!(needsMatch || this.pending)) {
      finish();
      return;
    }
    if (uniqueKey) {
      this.reserved.add(uniqueKey);
    }
    if (submit) {
      this.pendingSubmits.add(fields);
    }
    // Preserve event order while Web Crypto computes advanced matching values.
    this.pending = this.deliverMatched(
      this.pending,
      pixel.userData,
      fields,
      form,
      () => {
        if (!submit || this.pendingSubmits.delete(fields)) {
          finish();
        }
      }
    );
  }
  async deliver(fields: URLSearchParams, keepalive: boolean) {
    try {
      await this.runtime.deliver(fields, keepalive, this.requests.signal);
    } catch {
      // A custom runtime may throw or reject. Keep later dispatches independent.
    }
  }
  async deliverMatched(
    previous: Promise<void> | undefined,
    data: UserData,
    fields: URLSearchParams,
    form: UserData,
    finish: () => void
  ) {
    const revision = this.generation;
    try {
      await previous;
    } catch {
      // An earlier failure must not skip matching for this event.
    }
    if (this.disposed || revision !== this.generation) {
      return;
    }
    try {
      for (const group of await Promise.all([
        match(data),
        match(form, "form"),
      ])) {
        for (const [key, value] of group) {
          fields.set(key, value);
        }
      }
    } catch {
      // Keep raw matching data local when Web Crypto is unavailable.
    }
    if (!(this.locked || this.disposed) && revision === this.generation) {
      finish();
    }
  }
  broadcast(event: Event, automatic = false) {
    const unique =
      event.name === "PageView" || event.name === "PixelInitialized";
    for (const pixel of this.pixels.values()) {
      const key = `${pixel.id}:${event.name}`;
      if (
        pixel.trackSingleOnly ||
        (unique && !automatic && (this.seen.has(key) || this.reserved.has(key)))
      ) {
        continue;
      }
      this.emit(pixel, event, unique ? { uniqueKey: key } : {});
    }
  }
  single(id: string, event: Event) {
    const pixel = this.pixels.get(id);
    if (pixel) {
      this.emit(pixel, event);
    }
  }
  set(key: string, value: boolean | string, id?: string) {
    const enabled = value === true || value === "true";
    if (key === "autoConfig" || key === "smartSetup") {
      this.automation.set(key + (id ?? ""), enabled);
      return;
    }
    if (key === "firstPartyCookies") {
      if (id) {
        this.cookies.set(id, enabled);
      } else {
        this.defaultCookies = enabled;
      }
      return;
    }
    const pixel = id && this.pixels.get(id);
    if (!pixel) {
      return;
    }
    switch (key) {
      case "trackSingleOnly": {
        pixel.trackSingleOnly = enabled;
        break;
      }
      case "agent": {
        pixel.agent = String(value);
        break;
      }
      case "codeless": {
        pixel.codeless = String(value);
        break;
      }
      default: {
        break;
      }
    }
  }
  consent(action: "revoke" | "grant") {
    if (action === "revoke") {
      const { requests } = this;
      this.generation += 1;
      this.locked = true;
      this.requests = new AbortController();
      this.pending = undefined;
      this.reserved.clear();
      this.pendingSubmits.clear();
      try {
        // Pages revoke before their first init as a default, not as an answer.
        if (
          this.pixels.size ||
          this.queue.some(
            ([command]) => command === "init" || command === "addPixelId"
          )
        ) {
          this.runtime.clearCookies?.();
        }
      } finally {
        // Last, because an abort listener can send, destroy or grant again.
        requests.abort();
      }
    }
    if (action === "grant") {
      this.locked = false;
      while (!this.locked && this.queue.length) {
        const next = this.queue.shift();
        if (next) {
          this.dispatch(next);
        }
      }
    }
  }
  dispatch(command: Command) {
    if (this.disposed) {
      return;
    }
    if (command[0] === "consent") {
      this.consent(command[1]);
      return;
    }
    if (
      (command[0] === "init" || command[0] === "addPixelId") &&
      NUMERIC.test(String(command[1])) &&
      !this.claims.add(`meta:${command[1]}`)
    ) {
      // A listener of the claim disposed this client.
      return;
    }
    if (this.locked) {
      if (!this.dropsDenied || setupCommands.has(command[0])) {
        this.queue.push(copyInput(command));
      }
      return;
    }
    if (isReport(command)) {
      this.track([
        "track",
        command[0].slice(6),
        command[1] ?? {},
        command[2] ?? {},
      ]);
      return;
    }
    this.run(command);
  }
  track(command: Extract<Command, { 0: "track" | "trackCustom" | "send" }>) {
    const override =
      command[0] === "track" &&
      command[1] === "CustomEvent" &&
      command[2]?.event;
    this.broadcast({
      data: command[2],
      name: override ? String(override) : command[1],
      options: command[3],
    });
  }
  run(command: Command) {
    switch (command[0]) {
      case "init":
      case "addPixelId": {
        this.init(String(command[1]), command[2], command[3]?.agent);
        break;
      }
      case "set": {
        this.set(command[1], command[2], command[3]);
        break;
      }
      case "optIn":
      case "optOut": {
        if (command[2] === "FirstPartyCookies") {
          this.cookies.set(command[1], command[0] === "optIn");
        }
        break;
      }
      case "dataProcessingOptions": {
        const [, options, country, state] = command;
        this.processing = processingOptions(options, country, state);
        break;
      }
      case "setUserProperties": {
        if (!this.processing?.options.includes("LDU")) {
          this.single(command[1], {
            data: command[2],
            method: 3,
            name: "UserProperties",
          });
        }
        break;
      }
      case "send": {
        for (const pixel of this.pixels.values()) {
          this.emit(pixel, { data: command[2], name: command[1] });
        }
        break;
      }
      case "track":
      case "trackCustom": {
        this.track(command);
        break;
      }
      case "trackSingle":
      case "trackSingleCustom": {
        this.single(command[1], {
          data: command[3],
          method: command[0] === "trackSingle" ? 1 : 2,
          name: command[2],
          options: command[4],
        });
        break;
      }
      default: {
        break;
      }
    }
  }
}

const connect = (options: MetaOptions, dropsDenied: boolean, route: string) => {
  const controller = new Controller(options, dropsDenied, route);
  const fbq = (...args: Command | [Command]) => {
    controller.dispatch(isLegacy(args) ? args[0] : args);
  };
  return Object.assign(fbq, {
    addInitHandler: (handler: Handler) => {
      controller.handlers.add(handler);
      for (const pixel of controller.pixels.values()) {
        handler(pixel);
      }
    },
    callMethod: fbq,
    destroy: () => controller.destroy(),
    flush: () => controller.pending ?? Promise.resolve(),
    getState: () => ({
      pixelInitializationTime: controller.initialized,
      pixels: [...controller.pixels.values()],
    }),
    init: (id: string, userData: UserData = {}) => fbq("init", id, userData),
    loaded: true,
    push: fbq,
    queue: controller.queue,
    send: (event: string, data: EventData = {}) => fbq("send", event, data),
    set: (
      ...args: [
        key: Extract<Command, { 0: "set" }>[1],
        value: boolean | string,
        id?: string,
      ]
    ) =>
      args[2] === undefined
        ? fbq("set", args[0], args[1])
        : fbq("set", args[0], args[1], args[2]),
    version: VERSION,
  });
};

export const createFbq = (options: MetaOptions = {}) =>
  connect(options, false, "createFbq()");

export type Fbq = ReturnType<typeof createFbq>;
interface Bootstrap {
  queue: (Command | [Command])[];
  disablePushState?: boolean;
  callMethod?: (...command: Command) => void;
  pixelId?: string;
}
interface Host {
  readonly location?: Location;
  fbq?: Bootstrap;
  _fbq?: Bootstrap;
}

const installed = createRegistry<Host, Fbq>();

/**
 * Replaces an existing snippet. First-party cookies are on unless you turn them
 * off, because the Events Manager setting is not available here.
 */
export const installMetaPixel = (
  options: MetaOptions = {},
  host: Host = window
) => {
  const existing = installed.get(host);
  if (existing) {
    return existing;
  }
  const { fbq: previous, _fbq: previousAlias } = host;
  const stub = previous ?? previousAlias;
  if (stub?.callMethod) {
    throw new Error("An existing Meta Pixel is already active");
  }
  const api = connect(
    {
      firstPartyCookies: true,
      ...options,
      disablePushState:
        options.disablePushState ?? stub?.disablePushState ?? false,
    },
    false,
    "installMetaPixel()"
  );
  const pending = stub?.queue?.splice(0) ?? [];
  if (stub) {
    stub.callMethod = api.callMethod;
  }
  host.fbq = api;
  host._fbq = api;
  installed.set(host, api);
  const dispose = api.destroy;
  api.destroy = () => {
    if (!installed.release(host, api)) {
      return;
    }
    dispose();

    if (host.fbq === api) {
      if (previous) {
        host.fbq = previous;
      } else {
        delete host.fbq;
      }
    }
    if (host._fbq === api) {
      if (previousAlias) {
        host._fbq = previousAlias;
      } else {
        delete host._fbq;
      }
    }
    if (stub?.callMethod === api.callMethod) {
      delete stub.callMethod;
    }
  };
  // A default revocation comes before the pixel, as it does before an init.
  while (pending[0]) {
    const command = isLegacy(pending[0]) ? pending[0][0] : pending[0];
    if (command[0] !== "consent") {
      break;
    }
    pending.shift();
    api(...command);
  }
  if (stub?.pixelId) {
    api("addPixelId", stub.pixelId);
  }
  for (const command of pending) {
    api(...command);
  }
  return api;
};

export const createMetaPixel = (options: ClientOptions) => {
  const fbq = connect(options, true, "createMetaPixel()");
  const processing = options.dataProcessingOptions;
  if (processing) {
    if (processing.country !== undefined && processing.state !== undefined) {
      fbq(
        "dataProcessingOptions",
        processing.options,
        processing.country,
        processing.state
      );
    } else {
      fbq("dataProcessingOptions", processing.options);
    }
  }
  fbq(
    "init",
    options.pixelId,
    options.userData ?? {},
    options.agent ? { agent: options.agent } : {}
  );
  return {
    consent: (action: "grant" | "revoke") => fbq("consent", action),
    destroy: fbq.destroy,
    fbq,
    flush: fbq.flush,
    pageView: (data: EventData = {}, eventOptions: EventOptions = {}) =>
      fbq("track", "PageView", data, eventOptions),
    track: (...args: StandardArguments) => fbq("track", ...args),
    trackCustom: (
      name: string,
      data: EventData = {},
      eventOptions: EventOptions = {}
    ) => fbq("trackCustom", name, data, eventOptions),
  };
};
