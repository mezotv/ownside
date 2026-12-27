import { observeRules } from "@ownside/core/automation";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import { observeHistory } from "@ownside/core/navigation";
import { writeStorage, readStorage } from "@ownside/core/storage";
import { copyInput } from "@ownside/core/values";

import { matchContact, pageMetadata } from "./automation.js";
import {
  clearCookies,
  enableCookies,
  matchingCookie,
  readCookie,
  snapshot,
  transport,
} from "./browser.js";
import {
  add,
  eventFields,
  identify,
  initFields,
  persistable,
} from "./protocol.js";
import type {
  Rdt,
  RedditCommand,
  RedditEvent,
  RedditEventName,
  RedditInit,
  RedditOptions,
  RedditPixelOptions,
} from "./types.js";

export type * from "./types.js";

type Page = ReturnType<typeof snapshot> & {
  submitMatch?: Promise<URLSearchParams>;
};
const numeric = (input: RedditInit | RedditEvent) =>
  Number.isFinite(input.phoneNumber) || Number.isFinite(input.externalId);
const initAliases = ["phone_number", "external_id", "lead_ids"];
const trackAliases = [
  ...initAliases,
  "custom_event_name",
  "item_count",
  "value_decimal",
  "transaction_id",
  "order_id",
  "conversion_id",
];

type PixelState = Pick<
  Rdt,
  "pixelId" | "enableFirstPartyCookies" | "uuid" | "clickId" | "debug"
>;

class Client {
  readonly send = transport();
  readonly pending = new Set<Promise<void>>();
  /** Commands that have not finished, in the order of their calls. */
  readonly queued = new Set<RedditCommand>();
  readonly options: RedditOptions;
  readonly rdt: PixelState;
  controller = new AbortController();
  chain = Promise.resolve();
  first = true;
  multiple = false;
  submitPixel: string | null | undefined;
  submitAllowed = false;
  cookies = true;
  config = new URLSearchParams();
  remembered = new Set<string>();
  direct = "";
  clickMatches = false;
  initialized = false;
  initAlias = false;
  numericId = false;
  disposed = false;
  decimal = true;
  savedMetadata?: string;
  constructor(options: RedditOptions, rdt: PixelState) {
    this.options = options;
    this.rdt = rdt;
    if (options.consent === false) {
      this.controller.abort();
    } else {
      this.watch();
    }
  }
  watch() {
    if (!this.options.rules?.length) {
      return;
    }
    const { signal } = this.controller;
    const interactions = this.options.rules.filter(
      (rule) => rule.trigger !== "url"
    );
    const stop = observeRules(document, interactions, (rule) => {
      this.enqueue(
        ["track", rule.event, rule.metadata ?? {}],
        rule.trigger === "submit"
      );
    });
    signal.addEventListener("abort", stop, { once: true });
    if (this.options.rules.some((rule) => rule.trigger === "url")) {
      let path = location.pathname;
      const navigate = () => {
        if (path !== location.pathname) {
          path = location.pathname;
          this.onPath();
        }
      };
      window.addEventListener("popstate", navigate, { signal });
      if (window.history) {
        signal.addEventListener(
          "abort",
          observeHistory(window.history, navigate),
          { once: true }
        );
      }
    }
  }
  onPath() {
    for (const rule of this.options.rules ?? []) {
      if (rule.trigger === "url" && location.pathname === rule.pathname) {
        this.track(rule.event, rule.metadata);
      }
    }
  }
  setConsent(granted: boolean) {
    if (this.disposed) {
      return;
    }
    if (granted && this.controller.signal.aborted) {
      this.controller = new AbortController();
      this.watch();
    }
    if (!granted) {
      this.withdraw(true);
    }
  }
  /** Reset everything first. A listener for the abort can grant consent again. */
  withdraw(erase: boolean) {
    // Queued choices are older than any choice that follows the withdrawal.
    for (const args of this.queued) {
      this.keepChoice(args);
    }
    this.queued.clear();
    this.clearMetadata();
    this.multiple = false;
    this.submitPixel = undefined;
    this.submitAllowed = false;
    this.config = new URLSearchParams();
    this.initialized = false;
    this.remembered.clear();
    this.direct = "";
    delete this.rdt.clickId;
    delete this.rdt.uuid;
    delete this.rdt.pixelId;
    if (erase) {
      clearCookies();
    }
    this.controller.abort();
  }
  dispose() {
    if (!this.disposed) {
      this.disposed = true;
      this.withdraw(false);
    }
  }
  async flush(): Promise<void> {
    const { chain } = this;
    await chain;
    // Initialization can queue a URL rule. Include it in the same flush.
    if (this.chain !== chain) {
      return this.flush();
    }
    await Promise.all(this.pending);
  }
  changeCookies(enabled: boolean) {
    this.cookies = enabled;
    this.rdt.enableFirstPartyCookies = enabled;
    if (enabled) {
      const { uuid, click, remembered } = enableCookies(
        this.direct,
        this.config
      );
      this.rdt.uuid = uuid;
      this.rdt.clickId = click;
      for (const key of remembered) {
        this.remembered.add(key);
      }
    } else {
      clearCookies();
      delete this.rdt.uuid;
      this.rdt.clickId = this.direct;
      for (const key of this.remembered) {
        this.config.delete(key);
      }
      this.remembered.clear();
    }
  }
  get automationAllowed() {
    return (
      !this.multiple &&
      this.config.get("opt_out") !== "1" &&
      !this.config.get("dpm")
    );
  }
  clearMetadata() {
    if (
      this.savedMetadata &&
      readStorage("sessionStorage", "_rdt_cfg") === this.savedMetadata
    ) {
      writeStorage("sessionStorage", "_rdt_cfg", null);
    }
    delete this.savedMetadata;
  }
  async init(
    pixelId: string,
    options: RedditInit,
    page: Page,
    signal: AbortSignal
  ) {
    const ids = await identify(options);
    if (signal.aborted) {
      return;
    }
    const { rdt } = this;
    this.multiple ||= Boolean(rdt.pixelId && rdt.pixelId !== pixelId);
    rdt.pixelId = pixelId;
    rdt.debug = Boolean(options.debug);
    this.config = initFields(options, screen);
    this.clearMetadata();
    if (this.automationAllowed && this.options.pageMetadata) {
      const settings = { esc: { page_metadata: true } };
      const value = JSON.stringify({ pixelId, ...settings });
      if (writeStorage("sessionStorage", "_rdt_cfg", value)) {
        this.savedMetadata = value;
      }
    }
    this.remembered.clear();
    for (const [key, value] of ids) {
      if ((key !== "em" && key !== "pn") || persistable(value)) {
        this.config.set(key, value);
      }
    }
    this.initAlias = initAliases.some((key) => key in options);
    this.numericId = numeric(options);
    this.first = true;
    this.decimal = options.useDecimalCurrencyValues !== false;
    this.direct = page.click;
    this.clickMatches = Boolean(
      this.cookies &&
      !options.disableFirstPartyCookies &&
      this.direct &&
      this.direct === readCookie("_rdt_cid")
    );
    if (options.disableFirstPartyCookies) {
      this.changeCookies(false);
    } else if (this.cookies) {
      this.changeCookies(true);
    } else {
      rdt.clickId = this.direct;
    }
    this.initialized = true;
    this.onPath();
  }
  diagnostics(page: Page, event: RedditEvent, params: URLSearchParams) {
    const result = [
      `tsc-${Number(trackAliases.some((key) => key in event))}`,
      `iframe-${Number(page.framed)}`,
    ];
    if (this.first) {
      result.push(
        `isc-${Number(this.initAlias)}`,
        "pp-0",
        `mo-${Number(typeof MutationObserver !== "undefined")}`
      );
    }
    if (!this.multiple) {
      result.push("srv_cfg-0");
    }
    result.push("src_pid-0");
    if (this.multiple) {
      result.push("mpx-1");
    }
    if (this.first && this.direct) {
      result.push(
        `cid_top-${Number(page.fromTop)}`,
        `cid_rfr-${Number(page.fromReferrer)}`
      );
      if (this.cookies) {
        result.push(`cid_eq-${Number(this.clickMatches)}`);
      }
    }
    if (
      this.numericId ||
      numeric(event) ||
      [event.transactionId, event.orderId, event.conversionId].some(
        Number.isFinite
      )
    ) {
      result.push("n2s-1");
    }
    if (this.rdt.clickId) {
      result.push(`ifr_cid-${Number(page.framed)}`);
    }
    if (page.frameStatus) {
      result.push(`ifr_es-${page.frameStatus}`);
    }
    for (const field of ["em", "pn"]) {
      if (params.has(`auto_${field}`)) {
        result.push(`aam_${field}_xf-0`);
      }
    }
    if (params.has("pm")) {
      result.push("pms-1");
    } else {
      result.push(this.multiple ? "pms-7" : "pms-2");
    }
    this.first = false;
    return result.join(".");
  }
  async emit(
    name: string,
    event: RedditEvent,
    page: Page,
    signal: AbortSignal
  ) {
    if (!this.initialized) {
      return;
    }
    const collect = this.automationAllowed;
    // The sanitized event URL can hide query and fragment navigation.
    const meta =
      collect &&
      this.options.pageMetadata &&
      page.localHref === location.href &&
      (!page.framed || page.url === snapshot().url)
        ? pageMetadata()
        : undefined;
    const [params, identifiers, matches] = await Promise.all([
      eventFields(event, this.decimal),
      identify(event),
      collect && this.options.matchingScope
        ? (page.submitMatch ?? matchContact(this.options.matchingScope))
        : new URLSearchParams(),
    ]);
    if (signal.aborted) {
      return;
    }
    for (const [key, value] of identifiers) {
      if (key === "em" || key === "pn") {
        if (!persistable(value)) {
          params.set(key, value);
          continue;
        }
        this.remembered.delete(key);
        if (this.cookies) {
          matchingCookie(key, value);
        }
      }
      this.config.set(key, value);
    }
    for (const [key, value] of this.config) {
      if (!params.has(key)) {
        params.set(key, value);
      }
    }
    add(params, "id", this.rdt.pixelId);
    add(params, "event", name);
    add(params, "ts", Date.now());
    add(params, "click_id", this.rdt.clickId);
    add(params, "uuid", this.rdt.uuid);
    add(params, "esurl", page.url);
    add(params, "drfr", page.referrer);
    add(params, "partner_version", event.partner_version);
    for (const [key, value] of matches) {
      params.set(key, value);
    }
    add(params, "pm", meta);
    params.set("db", this.diagnostics(page, event, params));
    const sent = this.send(params, signal);
    this.pending.add(sent);
    this.settle(sent);
  }
  async settle(sent: Promise<void>) {
    try {
      await sent;
    } catch {
      this.warn();
    } finally {
      this.pending.delete(sent);
    }
  }
  warn() {
    if (this.rdt.debug) {
      console.warn("Reddit Pixel could not process a command.");
    }
  }
  track(name: string, event: RedditEvent = {}) {
    this.command("track", name, event);
  }
  command = (...args: RedditCommand) => this.enqueue(args);
  // The cookie choice is a setting. It applies again after a new grant.
  keepChoice([name, , options]: RedditCommand) {
    if (
      name === "disableFirstPartyCookies" ||
      (name === "init" && options?.disableFirstPartyCookies)
    ) {
      this.cookies = false;
    } else if (name === "enableFirstPartyCookies") {
      this.cookies = true;
    }
  }
  enqueue(input: RedditCommand, submit = false) {
    const { signal } = this.controller;
    const args = copyInput(input);
    if (signal.aborted) {
      this.keepChoice(args);
      return;
    }
    const page: Page = snapshot();
    if (args[0] === "init" && this.options.matchingScope) {
      // A queued init can change privacy settings before its hashes are ready.
      // A pixel switch disables automatic matching until consent is reset.
      const [, id, options] = args;
      this.submitPixel =
        this.submitPixel === undefined || this.submitPixel === id ? id : null;
      this.submitAllowed =
        Boolean(this.submitPixel) &&
        !options?.optOut &&
        !String(options?.dpm ?? "").trim();
    } else if (submit && this.options.matchingScope) {
      // Read synchronously during capture. Only the digest promise enters the queue.
      page.submitMatch = this.submitAllowed
        ? matchContact(this.options.matchingScope)
        : Promise.resolve(new URLSearchParams());
    }
    this.queued.add(args);
    this.chain = this.process(this.chain, args, page, signal);
  }
  async process(
    previous: Promise<void>,
    args: RedditCommand,
    page: Page,
    signal: AbortSignal
  ) {
    try {
      await previous;
      if (signal.aborted) {
        return;
      }
      switch (args[0]) {
        case "init": {
          await this.init(String(args[1]), args[2] ?? {}, page, signal);
          break;
        }
        case "track": {
          await this.emit(args[1], args[2] ?? {}, page, signal);
          break;
        }
        case "enableFirstPartyCookies": {
          this.changeCookies(true);
          break;
        }
        case "disableFirstPartyCookies": {
          this.changeCookies(false);
          break;
        }
        default: {
          break;
        }
      }
    } catch {
      this.warn();
    } finally {
      this.queued.delete(args);
    }
  }
}

export const createRedditPixel = (options: RedditPixelOptions) => {
  const id = options.pixelId.trim();
  if (!id) {
    throw new TypeError("Missing Reddit pixel ID");
  }
  const settings = copyInput(options);
  const client = new Client(settings, {});
  const initialize = () => client.command("init", id, settings);
  initialize();
  return {
    custom: (name: string, metadata: RedditEvent = {}) =>
      client.track("Custom", { ...metadata, customEventName: name }),
    dispose: () => client.dispose(),
    flush: () => client.flush(),
    pageView: (metadata?: RedditEvent) => client.track("PageVisit", metadata),
    setConsent(granted: boolean) {
      const denied = client.controller.signal.aborted;
      client.setConsent(granted);
      if (denied && granted) {
        initialize();
      }
    },
    setCookies: (enabled: boolean) =>
      client.command(
        enabled ? "enableFirstPartyCookies" : "disableFirstPartyCookies"
      ),
    track: (event: RedditEventName, metadata?: RedditEvent) =>
      client.track(event, metadata),
  };
};

interface Host extends Window {
  rdt?: Rdt;
}
interface Installation {
  rdt: Rdt;
  setConsent: (granted: boolean) => void;
  dispose: () => void;
  flush: () => Promise<void>;
}
const installations = createRegistry<Host, Installation>();
export const installRedditPixel = (
  options: RedditOptions = {}
): Installation => {
  const host: Host = window;
  const existing = installations.get(host);
  if (existing) {
    return existing;
  }
  const previous = host.rdt;
  if (previous?.sendEvent) {
    throw new Error("Reddit Pixel is already installed");
  }
  const rdt: Rdt = previous ?? ((...args) => rdt.sendEvent?.(...args));
  const client = new Client(options, rdt);
  rdt.sendEvent = client.command;
  host.rdt = rdt;
  for (const args of rdt.callQueue?.splice(0) ?? []) {
    client.command(...args);
  }
  const active = {
    dispose() {
      if (client.disposed) {
        return;
      }
      client.dispose();
      installations.release(host, active);
      if (rdt.sendEvent === client.command) {
        delete rdt.sendEvent;
        delete rdt.debug;
        delete rdt.enableFirstPartyCookies;
      }
      if (!previous && host.rdt === rdt) {
        delete host.rdt;
      }
    },
    flush: () => client.flush(),
    rdt,
    setConsent: (granted: boolean) => client.setConsent(granted),
  };
  installations.set(host, active);
  return active;
};
