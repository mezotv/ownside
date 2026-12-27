import { randomId } from "@ownside/core/crypto";
import { observeHistory } from "@ownside/core/navigation";

import { Beacons, fit, requestUrl } from "./beacon.js";
import { bridgeClarity, shareProject } from "./clarity.js";
import { Consent } from "./consent.js";
import type { TcfData } from "./consent.js";
import {
  checkEvent,
  eventFields,
  inheritedNames,
  isFields,
  isKnown,
  isText,
  legacyFields,
  serialize,
  UetError,
} from "./fields.js";
import type { Wire } from "./fields.js";
import { googleFields } from "./google.js";
import { Identity, isIdentifier, timeId } from "./identity.js";
import {
  browserHints,
  deviceFields,
  documentFields,
  isFramed,
  loadTimes,
  pageAddress,
} from "./page.js";
import type { Hints } from "./page.js";
import { isEarly, parseCall, parseStub } from "./queue.js";
import type { Command } from "./queue.js";
import type {
  UetCommand,
  UetConsentFields,
  UetContact,
  UetFields,
  UetSettings,
  UetSignals,
  UetValue,
} from "./types.js";

interface Host extends Window {
  enhanced_conversion_data?: UetContact;
}
type EventCommand = Extract<Command, { verb: "event" }>;

const domains = { limited: "bat.bing.net", standard: "bat.bing.com" };
const idLength = 36;
const insightLength = 128;
const storedLength = idLength + 1 + insightLength;
const session = { name: "_uetsid", seconds: 86_400 };
const visitor = { name: "_uetvid", seconds: 33_696_000 };
const clickSeconds = 7_776_000;
const clickPrefix = "_uet";
const clicks = ["msclkid", "clxid"] as const;
const debugCookie = "_uetdbg";
const debugId = /^(?:\d{13}|[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})$/u;
const pageId = /^[\da-f]{8}-?(?:[\da-f]{4}-?){3}[\da-f]{12}$/iu;
const identityCookies = [
  session.name,
  visitor.name,
  "_uetmsclkid",
  "_uetclxid",
  debugCookie,
];

const queryValue = (address: string, name: string) =>
  new RegExp(`[?&]${name}=(?<value>[^&#]*)`, "iu").exec(address)?.groups?.value;
const sameHost = (left: string, right: string) =>
  URL.canParse(left) &&
  URL.canParse(right) &&
  new URL(left).hostname === new URL(right).hostname;
const split = (stored: string | undefined) => {
  const [id = "", ...rest] = stored?.split("|") ?? [];
  return { id, insight: rest.length ? rest.join("|") : undefined };
};
const bodyReady = () =>
  Boolean(document.body) && document.readyState !== "loading";

const versionOf = ({ Ver }: UetSettings) => (String(Ver) === "1" ? 1 : 2);
/** The tag ID that a snippet's options name. */
export const tagIdOf = (settings: UetSettings) => {
  const id =
    versionOf(settings) === 1
      ? (settings.ti ?? "")
      : settings.ti || settings.tagId || "";
  return String(id).replaceAll(/[^\w-]/gu, "");
};
/** Delete the identifiers of this and earlier visits from the browser. */
export const forgetVisitor = ({ cookieDomain, cookieFlags }: UetSettings) => {
  const identity = new Identity(cookieDomain, cookieFlags);
  for (const name of identityCookies) {
    identity.clear(name);
  }
};

/** One UET tag. Compatible with the object the vendor script assigns to `uetq`. */
export class Uet {
  readonly settings: UetSettings;
  /** The encoded parameters of the latest 20 events. */
  readonly snippetEventQueue: string[] = [];
  /** True once queued events have been processed. */
  uetLoaded = false;
  readonly version: number;
  readonly tag: string;
  private readonly consent: Consent;
  private readonly identity: Identity;
  private readonly base = new Map<string, string>();
  private readonly pageValues = new Map<string, UetValue>();
  private readonly clickIds = new Map<string, string>();
  private readonly controller = new AbortController();
  private readonly started = Promise.withResolvers<null>();
  private readonly action: string;
  private queue: Command[] = [];
  /** Stub events, which follow the first page event. */
  private held: Command[] = [];
  private stub: UetValue[];
  private beacons: Beacons | undefined;
  private hints: Hints = {};
  private waiting = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private phase = { consent: false, detected: false, early: false, tcf: false };
  private count = 0;
  private pageSent = false;
  private listening = false;
  private externalPage = false;
  private address: string;
  private override: string | undefined;
  private previous = "";

  constructor(settings: UetSettings, stub: UetValue[] = []) {
    this.settings = settings;
    this.stub = stub;
    this.address = location.href;
    this.version = versionOf(settings);
    this.tag = tagIdOf(settings);
    this.consent = new Consent(settings.signals);
    this.identity = new Identity(settings.cookieDomain, settings.cookieFlags);
    this.action = this.version === 1 ? String(settings.advertiserId ?? 0) : "0";
    this.describeTag();
    this.newPage();
    this.askBrowser();
    if (settings.clarity) {
      bridgeClarity(settings.clarity, () => this.pageId, this.signal);
      if (this.debug) {
        shareProject(settings.clarity, this.tag, this.signal);
      }
    }
    this.advance();
  }

  get signal() {
    return this.controller.signal;
  }
  get pageId() {
    return this.base.get("mid") ?? "";
  }
  /** Parameters shared by every request. */
  get beaconParams() {
    return Object.fromEntries(this.base);
  }
  private get muted() {
    const name = this.settings.msDnsCookie || "_uetmsdns";
    return this.identity.cookie(name, 1) === "1";
  }
  private get storable() {
    return (
      !this.signal.aborted &&
      this.version === 2 &&
      this.settings.storeConvTrackCookies !== false &&
      this.consent.storage
    );
  }

  private describeTag() {
    const { base, settings } = this;
    if (this.version === 1) {
      base.set("tagId", String(settings.tagId ?? ""));
    } else if (this.tag) {
      base.set("ti", this.tag);
    }
    base.set("Ver", String(this.version));
    if (settings.tm && this.version === 2) {
      base.set("tm", encodeURIComponent(settings.tm));
    }
    const requested = queryValue(location.href, "bat_debug");
    const fresh = requested && debugId.test(requested) ? requested : undefined;
    if (fresh) {
      this.identity.write(debugCookie, fresh, {
        backup: false,
        maximum: idLength,
        replace: true,
        seconds: 0,
      });
    }
    this.isDebugStored = !fresh;
    this.debug = fresh ?? this.identity.cookie(debugCookie, idLength);
    if (this.debug && !debugId.test(this.debug)) {
      this.debug = undefined;
    }
    if (this.debug && window.opener && this.tag) {
      this.acknowledgeDebug();
    }
  }
  private debug: string | undefined;
  /** The debug ID came from the cookie of an earlier page, not from this address. */
  private isDebugStored = false;

  // Microsoft Ads opens the page and waits for this message in debug mode.
  private acknowledgeDebug() {
    const { referrer } = document;
    const source = URL.canParse(referrer) ? new URL(referrer) : undefined;
    const trusted =
      source?.protocol === "https:" &&
      source.hostname.endsWith(".microsoft.com");
    const opener: Window = window.opener;
    opener.postMessage(
      { tagId: this.tag, type: "AckBatDbgMode" },
      trusted ? source.origin : "https://ui.ads.microsoft.com"
    );
  }

  private newPage() {
    this.base.set("mid", randomId());
    this.count = 0;
  }

  private async askBrowser() {
    const answer = browserHints();
    if (!answer) {
      return;
    }
    this.waiting = true;
    const release = () => {
      this.waiting = false;
      this.advance();
    };
    const timeout = setTimeout(release, 50);
    this.hints = await answer;
    clearTimeout(timeout);
    if (this.waiting) {
      release();
    }
  }

  /**
   * Move through startup: wait for the body, detect consent, apply early
   * commands, wait for a consent decision, then process the queued events.
   */
  private advance() {
    if (this.signal.aborted || this.uetLoaded || this.waiting) {
      return;
    }
    if (!bodyReady()) {
      document.addEventListener("readystatechange", () => this.advance(), {
        once: true,
        signal: this.signal,
      });
      return;
    }
    this.beacons ??= new Beacons(this.settings.alt);
    const { phase } = this;
    if (!phase.detected) {
      phase.detected = true;
      this.detectConsent();
    }
    // A synchronous CMP callback can finish startup from inside detection.
    if (!phase.early && !this.uetLoaded) {
      phase.early = true;
      const stub = parseStub(this.stub.splice(0));
      this.held = stub.filter((command) => !isEarly(command));
      const early = [...stub, ...this.queue].filter(isEarly);
      this.queue = this.queue.filter((command) => !isEarly(command));
      for (const command of early) {
        this.run(command);
      }
    }
    if (!this.uetLoaded && !this.pausing()) {
      this.finish();
    }
  }

  private pausing() {
    const { consent, phase } = this;
    if (consent.enabled && consent.wait > 0 && !phase.consent) {
      phase.consent = true;
      this.timer = setTimeout(() => this.advance(), consent.wait);
      return true;
    }
    if (consent.tcf.enabled && !consent.tcf.loaded && !phase.tcf) {
      phase.tcf = true;
      this.timer = setTimeout(() => this.advance(), 500);
      return true;
    }
    return false;
  }

  private finish() {
    clearTimeout(this.timer);
    this.enforce();
    // The first page event appends the stub's events to this queue.
    for (const command of this.queue) {
      this.run(command);
    }
    this.queue = [];
    this.uetLoaded = true;
    this.started.resolve(null);
  }

  private detectConsent() {
    const { consent, settings } = this;
    if (
      settings.disableContainer ||
      settings.enableAutoConsent === false ||
      consent.locked ||
      !consent.unanswered
    ) {
      return;
    }
    const known = Consent.fromGoogle();
    if (known) {
      const [topic, fields] = known;
      this.push("consent", topic, fields);
    }
    if (!consent.tcf.enabled) {
      consent.subscribe(true, (data) => this.receiveTcf(data));
    }
  }

  private receiveTcf(data: TcfData) {
    if (this.signal.aborted) {
      return;
    }
    const { tcf } = this.consent;
    this.consent.receive(data);
    this.applyStorage();
    if (this.uetLoaded) {
      this.enforce();
    }
    if (!tcf.detected || tcf.grant) {
      this.pingConsent("tcf");
    }
    clearTimeout(this.timer);
    this.advance();
  }

  private applyStorage() {
    const changed = this.consent.refresh();
    this.beacons?.notify("UetConsent", {
      adStorageConsent: this.consent.storage,
    });
    if (!changed) {
      return;
    }
    if (this.consent.storage) {
      this.identify();
    } else {
      for (const name of ["sid", "uid", "vid", "vids", ...clicks]) {
        this.base.delete(name);
      }
    }
  }

  private enforce() {
    const change = this.consent.enforce();
    if (change || this.consent.enforced) {
      this.applyStorage();
    }
    if (change) {
      this.pingConsent(change);
    }
  }

  push(...args: UetCommand) {
    if (this.signal.aborted) {
      return;
    }
    // SAFETY: UetCommand describes plain JSON values, which UetValue covers.
    const command = parseCall(args as readonly UetValue[]);
    if (!command) {
      return;
    }
    this.enqueue(command);
  }

  private enqueue(command: Command) {
    if (this.uetLoaded || (this.phase.early && isEarly(command))) {
      this.run(command);
    } else {
      this.queue.push(command);
    }
  }

  private run(command: Command) {
    if (this.signal.aborted) {
      return;
    }
    switch (command.verb) {
      case "event": {
        this.track(command);
        break;
      }
      case "set": {
        this.setValues(command.fields);
        break;
      }
      case "consent": {
        this.setConsent(command.topic, command.fields);
        break;
      }
      default: {
        const { fields, topic } = command;
        if (
          topic === "tcf" &&
          fields.enabled === true &&
          !this.consent.locked
        ) {
          this.consent.subscribe(false, (data) => this.receiveTcf(data));
        }
      }
    }
  }

  private setValues(fields: UetFields) {
    for (const [name, value] of Object.entries(fields)) {
      if (!isKnown(name)) {
        continue;
      }
      this.pageValues.set(name, value);
      if (name === "pid" && this.pageSent) {
        this.guard(() => {
          const contact = this.describe({ pid: value }).get("pid");
          if (contact) {
            this.sendContact(contact);
          }
        });
      }
    }
  }

  private setConsent(topic: string, fields: UetConsentFields) {
    const { consent } = this;
    if (consent.locked) {
      return;
    }
    const { ad_storage: storage, source, wait_for_update: wait } = fields;
    const known = Object.hasOwn(fields, "ad_storage");
    const choice = new Map([["gasc", storage === "denied" ? "D" : "G"]]);
    const google = source === "gtm_update" && known;
    if (google && consent.observesGoogle) {
      this.ping("gtmConsent", choice);
      return;
    }
    if (source?.startsWith("gtm_") && !google && source !== "gtm_auto") {
      return;
    }
    consent.enabled = true;
    if (topic === "default") {
      if (known && !consent.updated) {
        consent.decide(fields);
      }
      this.applyStorage();
      this.pingConsent("default");
      const delay = Math.trunc(Number(wait));
      if (delay > 0) {
        consent.wait = Math.min(delay, 10_000);
      }
    } else if (topic === "update" && known) {
      consent.decide(fields);
      consent.updated = true;
      this.applyStorage();
      if (google) {
        this.ping("gtmConsent", choice);
      }
      this.pingConsent("update");
      if (this.phase.consent) {
        clearTimeout(this.timer);
        this.advance();
      }
    }
  }

  private report(message: string) {
    window.dispatchEvent(
      new CustomEvent("uetError", {
        detail: { errMsg: message, tagId: this.base.get("ti") },
      })
    );
  }

  /** Drop an event that breaks a documented rule, and report why. */
  private guard(task: () => void) {
    try {
      task();
    } catch (error) {
      if (!(error instanceof UetError)) {
        throw error;
      }
      this.report(error.message);
      const level = this.settings.errorBeaconLevel ?? 0;
      if (level > 0 && !this.muted) {
        const message = encodeURIComponent(error.message);
        const wire = new Map([
          ...this.base,
          ["bo", String(this.count)] as const,
          ["errMsg", message] as const,
        ]);
        const url = `https://${domains.limited}/action-err/${this.action}`;
        this.beacons?.image(requestUrl(url, wire));
      }
    }
  }

  private describe(fields: UetFields) {
    return eventFields(fields, (message) => this.report(message));
  }

  private track(command: EventCommand) {
    if (this.settings.disableAutoPageView) {
      this.listen();
    }
    this.guard(() => {
      const page = command.action === "page_view";
      const fields = this.prepare(command, page);
      const wire = this.validate({ ...command, fields }, page);
      if (this.hints.label) {
        wire.set("cdl", encodeURIComponent(this.hints.label));
      }
      if (page) {
        this.trackPage(wire, command.legacy);
      } else if (wire.size) {
        this.trackAction(wire, command.legacy);
      }
    });
  }

  private prepare({ fields, legacy }: EventCommand, page: boolean) {
    const input = new Map(Object.entries(fields));
    const { allRep, gtagPid, pagePid } = this.settings;
    if (allRep || ["1", "true"].includes(String(input.get("rep")))) {
      input.set("rep", "1");
    } else {
      input.delete("rep");
    }
    this.enforce();
    if (!page) {
      return Object.fromEntries(input);
    }
    const host: Host = window;
    if (pagePid && !this.pageValues.has("pid")) {
      this.pageValues.set("pid", { ...pagePid });
    } else if (gtagPid && host.enhanced_conversion_data) {
      const { email: em, phone_number: ph } = host.enhanced_conversion_data;
      this.pageValues.set("pid", { em, ph });
    }
    if (legacy && this.pageValues.has("pid") && !input.has("pid")) {
      input.set("pid", this.pageValues.get("pid"));
    }
    const target = String(input.get("page_location") ?? "");
    if (URL.canParse(target)) {
      this.override = new URL(target).href;
    }
    return Object.fromEntries(input);
  }

  private validate({ action, fields, legacy }: EventCommand, page: boolean) {
    if (legacy) {
      return legacyFields(fields, (message) => this.report(message), page);
    }
    const input: UetFields = { ...fields, event_action: action };
    const merged = new Map(
      Object.entries(
        !page && Object.hasOwn(input, "gtm_tag_source")
          ? googleFields(input)
          : input
      )
    );
    for (const name of [...(inheritedNames(action) ?? []), "pid"]) {
      if (this.pageValues.has(name) && !merged.has(name)) {
        merged.set(name, this.pageValues.get(name));
      }
    }
    const wire = checkEvent(this.describe(Object.fromEntries(merged)));
    for (const name of ["page_location", "page_path"]) {
      const address = wire.get(name);
      if (address && this.settings.removeQueryFromUrls === true) {
        // The values are encoded already. The fragment stays, as in other addresses.
        wire.set(name, address.replace(/%3f.*?(?=%23|$)/iu, ""));
      }
    }
    if (page) {
      const allowed = new Set(inheritedNames(action));
      for (const name of wire.keys()) {
        if (!allowed.has(name)) {
          wire.delete(name);
        }
      }
    }
    return wire;
  }

  private trackAction(wire: Wire, legacy: boolean) {
    if (!legacy) {
      wire.set("en", "Y");
    }
    const { page } = pageAddress(this.override, true);
    wire.set("p", encodeURIComponent(page));
    deviceFields(wire);
    this.dispatch("custom", wire);
  }

  private describeAddress(wire: Wire) {
    const bare = this.settings.removeQueryFromUrls === true;
    const { page, referrer } = pageAddress(this.override, bare);
    wire.set("r", encodeURIComponent(referrer));
    loadTimes(wire, this.settings.navTimingApi === true);
    return encodeURIComponent(page);
  }

  // A virtual page keeps the current origin and replaces the path.
  private virtualAddress(path: string) {
    const start = /%3a%2f%2f/iu.exec(this.previous);
    if (!start) {
      return;
    }
    if (!/^%2f/iu.test(path)) {
      return this.previous;
    }
    const host = start.index + start[0].length;
    const end = this.previous.slice(host).search(/%2f/iu);
    const origin = end < 0 ? this.previous : this.previous.slice(0, host + end);
    return origin + path;
  }

  private trackPage(wire: Wire, legacy: boolean) {
    const path = legacy ? undefined : wire.get("page_path");
    const { disableAutoPageView, gtmTagSource } = this.settings;
    if (path === undefined) {
      if (this.pageSent || (disableAutoPageView && legacy)) {
        return;
      }
      if (gtmTagSource) {
        wire.set("gtm_tag_source", gtmTagSource);
      }
      wire.set("p", this.describeAddress(wire));
    } else {
      wire.set("spa", "Y");
      if (this.pageSent) {
        this.leave();
        if (!this.externalPage) {
          this.newPage();
        }
        wire.set("r", this.previous);
      } else {
        this.previous = this.describeAddress(wire);
      }
      const title = wire.get("page_title");
      if (title) {
        wire.set("tl", title);
        wire.delete("page_title");
      }
      const page = this.virtualAddress(path);
      if (!page) {
        return;
      }
      wire.set("p", page);
    }
    if (this.hints.platform) {
      const version = `pv=${encodeURIComponent(this.hints.platform)}`;
      wire.set("uach", encodeURIComponent(version));
    }
    this.pageSent = true;
    documentFields(wire);
    this.previous = wire.get("p") || this.previous;
    this.dispatch("pageLoad", wire);
    const contact = wire.get("pid");
    if (contact) {
      this.sendContact(contact);
    }
    this.listen();
  }

  private dispatch(event: "custom" | "pageLoad", wire: Wire) {
    wire.set("evt", event);
    if (isFramed()) {
      wire.set("ifm", "1");
    }
    this.identify();
    if (event === "pageLoad") {
      wire.set("sv", "2");
      if (this.clickIds.has("msclkid")) {
        wire.set("plt", performance.timeOrigin.toFixed(0));
      }
    }
    for (const [name, value] of this.consent.fields()) {
      wire.set(name, value);
    }
    if (this.externalPage) {
      wire.set("et", "up");
    }
    wire.set("cdb", this.consent.summary());
    if (this.debug && (this.consent.storage || !this.isDebugStored)) {
      wire.set("dbg", this.debug);
    }
    if (this.muted) {
      return;
    }
    const base = this.endpoint("action");
    const request = fit(base, this.combine(wire));
    this.beacons?.image(requestUrl(base, request));
    this.remember(serialize(request));
  }

  private remember(event: string) {
    this.snippetEventQueue.push(event);
    if (this.snippetEventQueue.length > 20) {
      this.snippetEventQueue.shift();
    }
    this.beacons?.notify("UetEvent", { uetEvent: event });
  }

  private endpoint(kind: "action" | "actionp") {
    const domain = this.consent.storage ? domains.standard : domains.limited;
    return `https://${domain}/${kind}/${this.action}`;
  }

  // Every request carries its position on the page.
  private combine(fields: Iterable<[string, string]>) {
    this.count += 1;
    return new Map([...this.base, ["bo", String(this.count)], ...fields]);
  }

  private sendContact(contact: string) {
    const wire = this.combine([
      ["evt", "pid"],
      ["pid", contact],
      ...this.consent.fields(),
    ]);
    if (!this.muted) {
      this.beacons?.image(requestUrl(this.endpoint("action"), wire));
    }
  }

  private ping(event: string, fields: Wire = new Map()) {
    if (this.muted) {
      return;
    }
    const wire = this.combine([
      ["evt", event],
      ...fields,
      ...this.consent.fields(),
    ]);
    void this.beacons?.ping(requestUrl(this.endpoint("actionp"), wire));
  }

  private pingConsent(source: string) {
    this.ping(
      "consent",
      new Map([
        ["src", source],
        ["cdb", this.consent.summary()],
      ])
    );
  }

  private identify() {
    this.useStored("sid", session);
    if (this.storable) {
      const name = this.settings.uidCookie || "_uetuid";
      const stored = this.identity.cookie(name, storedLength);
      const { id } = split(stored ?? this.identity.backup(name, storedLength));
      if (id) {
        this.base.set("uid", encodeURIComponent(id));
      }
    }
    if (this.pageValues.has("vid")) {
      const supplied = String(this.pageValues.get("vid"));
      const id = supplied.replaceAll(/[-{}]/gu, "").toLowerCase();
      if (isIdentifier(id)) {
        this.base.set("vid", id);
        this.base.set("vids", "3");
      }
    } else if (!this.settings.disableUetVid) {
      const status = this.useStored("vid", visitor);
      if (status) {
        this.base.set("vids", status);
      }
    }
    for (const name of clicks) {
      this.useClick(name);
    }
  }

  // Reuse or create a visitor or session ID. The result says which.
  private useStored(field: string, { name, seconds }: typeof session) {
    if (!this.storable) {
      return;
    }
    const cookie = this.identity.cookie(name, storedLength);
    const { id, insight } = split(
      cookie ?? this.identity.backup(name, storedLength)
    );
    const compact = id.replaceAll("-", "");
    const known = isIdentifier(compact);
    const next = known ? compact : timeId();
    const value = insight === undefined ? next : `${next}|${insight}`;
    this.identity.write(name, value, {
      backup: true,
      maximum: storedLength,
      replace: cookie !== undefined,
      seconds,
    });
    if (
      this.identity.cookie(name, storedLength) !== value &&
      this.identity.backup(name, storedLength) !== value
    ) {
      return;
    }
    this.base.set(field, next);
    return known ? "0" : "1";
  }

  private clickFromAddress(name: string, stored: string | undefined) {
    const bare = this.settings.removeQueryFromUrls === true;
    const { page, referrer } = pageAddress(this.override, bare);
    const read = (address: string) => {
      const value = queryValue(address, name)?.replaceAll(";", "");
      return value || undefined;
    };
    return (
      read(page) ??
      (!stored && sameHost(page, referrer) ? read(referrer) : undefined)
    );
  }

  private useClick(name: (typeof clicks)[number]) {
    if (!this.storable) {
      return;
    }
    const cookie = `_uet${name}`;
    const maximum = 32;
    const stored =
      this.identity.cookie(cookie, maximum, clickPrefix) ??
      this.identity.backup(cookie, maximum);
    const found =
      this.clickIds.get(name) ?? this.clickFromAddress(name, stored);
    const id = found ?? stored;
    if (!id) {
      this.base.set(name, "N");
      return;
    }
    this.clickIds.set(name, id);
    this.identity.write(cookie, id, {
      backup: true,
      maximum,
      prefix: clickPrefix,
      replace: true,
      seconds: clickSeconds,
    });
    const status = found && found !== stored ? "1" : "0";
    const kept = this.identity.cookie(cookie, maximum, clickPrefix) === id;
    const value = `${id}-${status}${kept ? "" : "N"}`;
    this.base.set(name, encodeURIComponent(value));
  }

  // The first page event also starts visibility and navigation tracking.
  private listen() {
    if (this.listening) {
      return;
    }
    this.listening = true;
    const { signal } = this;
    window.addEventListener("pagehide", () => this.leave(), { signal });
    window.addEventListener(
      "pageshow",
      ({ persisted }) => {
        if (persisted && !this.settings.disableVisibilityEvents) {
          this.ping("pageShow");
        }
      },
      { signal }
    );
    if (this.settings.enableAutoSpaTracking) {
      const navigate = () => this.navigate();
      window.addEventListener("popstate", navigate, { signal });
      const stop = observeHistory(window.history, navigate);
      signal.addEventListener("abort", stop, { once: true });
    }
    for (const command of this.held.splice(0)) {
      this.enqueue(command);
    }
  }

  private leave() {
    if (!this.settings.disableVisibilityEvents) {
      this.ping("pageHide");
    }
  }

  private navigate() {
    if (location.href === this.address) {
      return;
    }
    this.address = location.href;
    const path = location.pathname + location.search + location.hash;
    this.push("event", "page_view", { page_path: path });
  }

  /** Read data another Microsoft tag stored beside the session (0) or visitor (1) ID. */
  insightsGetCookie(kind: 0 | 1) {
    if (!this.storable) {
      return null;
    }
    const { name } = kind === 0 ? session : visitor;
    const stored =
      this.identity.cookie(name, storedLength) ??
      this.identity.backup(name, storedLength);
    return split(stored).insight ?? null;
  }

  insightsSetCookie(value: string, kind: 0 | 1) {
    if (!this.storable || !value || value.length > insightLength) {
      return;
    }
    const { name, seconds } = kind === 0 ? session : visitor;
    const cookie = this.identity.cookie(name, storedLength);
    const { id } = split(cookie ?? this.identity.backup(name, storedLength));
    this.identity.write(name, `${id}|${value}`, {
      backup: true,
      maximum: storedLength,
      replace: cookie !== undefined,
      seconds,
    });
  }

  /** Share one page ID with another tag. */
  setExternalMid(id: string) {
    if (isText(id) && pageId.test(id)) {
      this.base.set("mid", id);
      this.count = 0;
      this.externalPage = true;
    }
  }

  /** Apply account and region flags after startup. */
  setUserSignals(signals: UetSignals) {
    if (this.signal.aborted || !isFields({ ...signals })) {
      return;
    }
    this.consent.signals = signals;
    if (this.beacons) {
      this.detectConsent();
    }
    if (this.uetLoaded) {
      this.enforce();
    }
  }

  /** Report a second snippet for the same tag. */
  async reportDuplicate() {
    if (!this.uetLoaded) {
      await this.started.promise;
    }
    if (!this.signal.aborted) {
      this.ping("dedup");
    }
  }

  /** Resolve after startup and once pending images have loaded or failed. */
  async flush() {
    await this.started.promise;
    await this.beacons?.settled();
  }

  dispose() {
    if (this.signal.aborted) {
      return;
    }
    clearTimeout(this.timer);
    this.controller.abort();
    this.consent.unsubscribe();
    this.queue = [];
    this.held = [];
    this.beacons?.remove();
    this.started.resolve(null);
  }
}
