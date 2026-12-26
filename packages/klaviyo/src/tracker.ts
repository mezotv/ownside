import { pendingWork } from "@ownside/core/client";
import { writeStorage } from "@ownside/core/storage";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf, parseFields, textOf } from "@ownside/core/values";

import { jsonHeaders, postJson } from "./api.js";
import { isExcluded } from "./crawler.js";
import { encode } from "./encoding.js";
import {
  cacheEvent,
  clearCachedEvents,
  formatCachedProfile,
  sendCachedEvents,
} from "./events.js";
import {
  contactFields,
  identifies,
  Identity,
  readReferrers,
  saveReferrers,
} from "./identity.js";
import { splitIdentifiers } from "./keys.js";
import type { Identifier } from "./keys.js";
import { ProfileQueue } from "./profile-queue.js";
import { formatProfile, renameForCookie } from "./profile.js";
import { ServerCookie } from "./server-cookie.js";
import type { ServerCookieOptions } from "./server-cookie.js";
import {
  createSession,
  readGroups,
  readIdentifiers,
  readMatches,
  saveMatches,
} from "./sessions.js";
import type { IdentifierSource } from "./sessions.js";
import { clearViewedItems, saveViewedItem } from "./viewed.js";
import { describeVisit, readLinkIdentity } from "./visit.js";

export interface TrackerOptions {
  /** Keep events of unknown visitors, and send them after identification. Defaults to true. */
  cacheEvents?: boolean;
  /** The six-character public API key. */
  companyId?: string;
  /** Share the visitor cookie with subdomains, such as "example.com". */
  cookieDomain?: string;
  /** First-party values that the account may use to recognize visitors. */
  identifiers?: readonly IdentifierSource[];
  /** Store identities in this browser only and send nothing. */
  localOnly?: boolean;
  /** Restore the visitor cookie through a host on your own domain. */
  serverSideCookies?: ServerCookieOptions;
}

export interface IdentifyOptions {
  callback?: ((identity?: Fields) => void) | undefined;
  /** Runs after the server answered, also when it refused the profile. */
  finish?: (() => void) | undefined;
  /** Fields that hold registered identifiers, such as an Instagram handle. */
  keys?: readonly string[];
  /** Pass false to leave a visitor who is already known unchanged. */
  overwrite?: boolean;
  relationships?: Fields | undefined;
  /** Pass false to send the fields without storing them. */
  store?: boolean;
}
export interface TrackOptions {
  callback?: ((sent: boolean) => void) | undefined;
  relationships?: Fields | undefined;
  service?: string | undefined;
}

const isGood = (status: number) => status >= 200 && status < 300;
const operations = ["$append", "$unappend", "$unset"] as const;

/** Leave out list operations, and the members that they change. */
const withoutOperations = (fields: Fields): Fields => {
  const rest = { ...fields };
  for (const operation of operations) {
    const value = rest[operation];
    const names =
      operation === "$unset"
        ? listOf(value).map(String)
        : Object.keys(fieldsOf(value));
    for (const name of [...names, operation]) {
      Reflect.deleteProperty(rest, name);
    }
  }
  return rest;
};
const without = (fields: Fields, names: readonly string[]): Fields =>
  Object.fromEntries(
    Object.entries(fields).filter(([name]) => !names.includes(name))
  );

const isEqual = (one: Fields, other: Fields) =>
  JSON.stringify(one) === JSON.stringify(other);

/** Whether Klaviyo can tell whose profile the fields belong to. */
const isAddressed = (
  fields: Fields,
  token: string | undefined,
  identifiers: readonly Identifier[]
) => identifies(fields) || token !== undefined || identifiers.length > 0;

/** Where the reviews and the hub keep an ID of the visitor. */
const visitorKeys = ["kl-uid", "onsite_client_id"];

/** Klaviyo's onsite tracker. It runs only while consent is granted. */
export class Tracker {
  readonly identity = new Identity();
  account: string;
  private activity = false;
  private controller: AbortController | undefined;
  private delivering = false;
  /** Grows with each reset. Replies about an earlier visitor no longer count. */
  private epoch = 0;
  private readonly options: TrackerOptions;
  private profiles: ProfileQueue | undefined;
  private restored: Promise<void> | undefined;
  private serverCookie: ServerCookie | undefined;
  /** Callbacks of the page that did not run yet. */
  private readonly waiting = new Map<symbol, () => void>();
  private readonly work = pendingWork();

  constructor(options: TrackerOptions) {
    this.options = options;
    this.account = options.companyId ?? "";
    this.identity.domain = options.cookieDomain;
  }

  get active() {
    return this.controller !== undefined;
  }

  /** Whether identities stay in this browser. */
  get isLocal() {
    return this.options.localOnly === true;
  }

  /** The company, unless tracking is turned off for this visitor. */
  get company() {
    return this.controller && !isExcluded() ? this.account : "";
  }

  /** The company of the forms. Klaviyo shows them also while it does not track. */
  get owner() {
    return this.controller ? this.account : "";
  }

  /** Begin with the stored identity. The queue runs before the visit is reported. */
  start(queue: () => void) {
    const controller = new AbortController();
    this.controller = controller;
    this.profiles = new ProfileQueue(controller.signal, this.work.track);
    this.activity = false;
    this.identity.load();
    this.setAccount(this.account);
    queue();
    if (this.controller !== controller) {
      return;
    }
    this.trackActivity();
    this.startServerCookie(controller.signal);
    this.ensureClientId();
    if (this.identity.fields && this.identity.known) {
      this.identity.save(without(this.identity.fields, contactFields), false);
    }
    this.startSession();
  }

  setAccount(account: string) {
    this.account = account;
    if (this.company) {
      writeStorage("localStorage", "__kl_key", account);
    }
    return this.company || null;
  }

  stop() {
    this.controller?.abort();
    this.controller = undefined;
    this.profiles = undefined;
    this.serverCookie = undefined;
    this.restored = undefined;
    this.release();
  }

  /** Let the page go on when an answer can no longer come. */
  expect(done: ((result?: Value) => void) | undefined, otherwise?: Value) {
    if (!done) {
      return;
    }
    const call = Symbol("call");
    const settle = (result?: Value) => {
      if (this.waiting.delete(call)) {
        done(result);
      }
    };
    this.waiting.set(call, () => settle(otherwise));
    return settle;
  }

  private release() {
    for (const release of this.waiting.values()) {
      release();
    }
  }

  async flush() {
    this.profiles?.flush();
    await this.work.settled();
  }

  private ensureClientId() {
    if (!this.identity.clientId) {
      this.identity.clientId = encode(crypto.randomUUID());
      this.identity.save(this.identity.fields ?? {});
    }
  }

  clear() {
    this.identity.clear();
    clearViewedItems();
  }

  /** Forget the visitor, also what is still on its way. */
  reset() {
    this.epoch += 1;
    this.delivering = false;
    this.restored = undefined;
    this.profiles?.clear();
    this.identity.clientId = this.controller ? encode(crypto.randomUUID()) : "";
    this.clear();
    clearCachedEvents();
    saveMatches(null);
    for (const key of visitorKeys) {
      writeStorage("localStorage", key, null);
    }
    this.release();
  }

  /** The visitor refused. Works also when tracking never started on this page. */
  forget() {
    this.identity.forget();
    this.reset();
  }

  identify(given: Fields | undefined, options: IdentifyOptions = {}): Fields {
    const { keys = [], relationships = {}, store = true } = options;
    const { callback: done } = options;
    const { company, epoch, identity } = this;
    if (!this.controller) {
      done?.();
      return {};
    }
    const { identifiers, properties } = splitIdentifiers(given ?? {}, keys);
    this.replacePerson(given && properties);
    const current = identity.fields;
    const joined = { ...current, ...properties };
    const isSame =
      identifiers.length === 0 && current !== null && isEqual(current, joined);
    if (isSame || !company || (options.overwrite === false && current)) {
      return this.present(current ?? {}, relationships, done);
    }
    const token = textOf(properties._kx);
    const merged = without(joined, ["_kx", ...keys]);
    this.dropMarks(properties, token);
    if (this.options.localOnly) {
      this.keep(renameForCookie(withoutOperations(merged)), { store });
      return this.present(merged, {}, done);
    }
    const shown = this.present(merged, relationships);
    if (isAddressed(merged, token, identifiers)) {
      this.profiles?.add({
        company,
        fields: { ...merged, ...readReferrers() },
        finish: options.finish,
        handle: (reply) => {
          if (epoch === this.epoch) {
            this.settle(
              reply,
              { keys, merged, properties, store, token },
              done
            );
          }
        },
        identifiers,
        relationships: options.relationships,
        token,
      });
    } else {
      this.keep(merged, options);
    }
    return shown;
  }

  private replacePerson(fields: Fields | undefined) {
    if (fields && this.identity.conflicts(fields, this.company)) {
      this.clear();
    }
  }

  /** Remember fields that name nobody yet. */
  private keep(
    fields: Fields,
    { callback: done, store = true }: IdentifyOptions
  ) {
    if (store) {
      this.identity.save(fields);
    }
    done?.();
  }

  /** A new person starts without the session that recognized the previous one. */
  private dropMarks(properties: Fields, token: string | undefined) {
    const { identity } = this;
    const named = identifies(properties);
    if ((named || (token && identity.sessionId)) && !properties.klSessionId) {
      identity.remove("klSessionId");
    }
    if ((named || (token && identity.refreshed)) && !properties.sscRefreshed) {
      identity.remove("sscRefreshed");
    }
  }

  private present(
    fields: Fields,
    relationships: Fields,
    done?: (identity?: Fields) => void
  ) {
    if (identifies(fields)) {
      void this.work.track(this.deliverCached(fields, relationships));
    }
    const shown = without(fields, ["$exchange_id", "_kx", "klSessionId"]);
    done?.(shown);
    return shown;
  }

  private settle(
    reply: { status: number; text: string },
    sent: {
      keys: readonly string[];
      merged: Fields;
      properties: Fields;
      store: boolean;
      token: string | undefined;
    },
    done?: (identity?: Fields) => void
  ) {
    const { identity } = this;
    const { keys, merged, properties, store, token } = sent;
    if (!isGood(reply.status)) {
      identity.save(merged);
      return;
    }
    const meta = fieldsOf(parseFields(reply.text)?.meta);
    const issued = textOf(meta.exchange_id);
    if (!issued) {
      return;
    }
    if (meta.should_clear_cookie === true) {
      this.clear();
    }
    if (store) {
      const base = meta.should_clear_cookie === true ? properties : merged;
      const previous = identity.exchangeId;
      identity.save(
        renameForCookie(
          withoutOperations({
            ...without(base, contactFields),
            $exchange_id: issued,
          })
        ),
        false
      );
      if ((previous && previous !== issued) || (token && token !== issued)) {
        this.startSession();
      }
    } else {
      identity.save(
        without({ ...identity.fields, $exchange_id: issued }, keys),
        false
      );
    }
    void this.serverCookie?.seed(issued);
    this.trackActivity();
    done?.();
  }

  /** What Klaviyo learned from first-party identifiers goes with each event. */
  private recognition(): Fields {
    return {
      ...(this.options.identifiers?.length &&
        this.identity.sessionId && {
          extended_id: true,
          extended_id_metadata: readMatches(),
        }),
      ...(this.identity.refreshed && { ssc_refresh: true }),
    };
  }

  private async deliverCached(fields: Fields, relationships: Fields) {
    const extra = this.recognition();
    const profile = formatCachedProfile(fields);
    const { epoch } = this;
    // Calls in the same task can still add events, and the first visit does.
    await Promise.resolve();
    const { company, controller } = this;
    if (
      !controller ||
      !company ||
      epoch !== this.epoch ||
      this.delivering ||
      this.options.localOnly ||
      this.options.cacheEvents === false ||
      Object.keys(profile).length === 0
    ) {
      return;
    }
    this.delivering = true;
    try {
      await sendCachedEvents({
        company,
        extra,
        isCurrent: () => epoch === this.epoch,
        profile,
        relationships,
        signal: controller.signal,
      });
    } catch {
      // The events stay stored until the next identification.
    } finally {
      if (epoch === this.epoch) {
        this.delivering = false;
      }
    }
  }

  /** Send fields of a form, and wait until the visitor has an identity. */
  async identifyForm(fields: Fields, relationships: Fields) {
    const { company, controller } = this;
    const stored = this.identity.fields ?? {};
    const isNew = Object.entries(fields).some(
      ([name, value]) => JSON.stringify(stored[name]) !== JSON.stringify(value)
    );
    const { promise, resolve } = Promise.withResolvers<null>();
    if (!company || !controller || this.options.localOnly) {
      return;
    }
    this.identify(fields, { finish: () => resolve(null), relationships });
    if (isNew && identifies({ ...stored, ...fields })) {
      controller.signal.addEventListener("abort", () => resolve(null), {
        once: true,
      });
      await promise;
    }
  }

  /** Let flush() wait for work of the forms. */
  follow(work: Promise<void>) {
    void this.work.track(work);
  }

  sendCached(identity: Fields) {
    void this.work.track(this.deliverCached(identity, {}));
  }

  /** Report an event, or keep it until the visitor is known. */
  track(name: string, properties: Fields = {}, options: TrackOptions = {}) {
    const { callback: done, relationships, service = "api" } = options;
    const { company, controller, identity } = this;
    if (!controller || !company || this.options.localOnly) {
      done?.(false);
      return false;
    }
    if (!identity.fields || !identity.known) {
      if (this.options.cacheEvents !== false) {
        cacheEvent(name, {
          ...properties,
          ...(service === "klaviyo" && { service }),
        });
      }
      return false;
    }
    const { $event_id, $value, time, ...rest } = properties;
    const profile = formatProfile(identity.fields);
    const attributes = {
      metric: { data: { attributes: { name, service }, type: "metric" } },
      profile: {
        data: {
          attributes: { _kx: identity.exchangeId, ...profile },
          type: "profile",
        },
      },
      properties: {
        ...rest,
        $is_session_activity: true,
        $use_ip: true,
        ...this.recognition(),
      },
      ...(properties.unique_id && { unique_id: properties.unique_id }),
      ...("time" in properties && { time }),
      ...("$value" in properties && { value: $value }),
      ...("$event_id" in properties && { unique_id: $event_id }),
    };
    const send = async () => {
      await postJson({
        body: JSON.stringify({
          data: {
            attributes,
            type: "event",
            ...(relationships && { relationships }),
          },
        }),
        company,
        headers: jsonHeaders("2026-07-15"),
        path: "client/events/",
        signal: controller.signal,
      });
    };
    void this.work.track(send());
    done?.(true);
    return true;
  }

  /** Report the visit once. Until the visitor is known, it is only kept. */
  trackActivity() {
    if (this.activity || this.options.localOnly) {
      return;
    }
    saveReferrers();
    const visit = describeVisit();
    this.identify(readLinkIdentity(this.company), {
      callback: () => {
        this.activity = this.track("__activity__", visit);
      },
    });
  }

  trackViewedItem(item: Fields, done?: () => void) {
    if (!this.controller) {
      done?.();
      return;
    }
    const viewed = saveViewedItem(item);
    this.identify({ $viewed_items: viewed }, { callback: done, store: false });
  }

  /** The matching groups. A visitor who is not known belongs to none. */
  async groups(names: readonly string[]) {
    const { company, controller, identity } = this;
    const token = identity.exchangeId ?? textOf(readLinkIdentity(company)?._kx);
    if (!token || !controller || !company || names.length === 0) {
      return [];
    }
    try {
      return await readGroups(controller.signal, company, names, token);
    } catch {
      return [];
    }
  }

  private startServerCookie(signal: AbortSignal) {
    const { serverSideCookies: options } = this.options;
    if (options && this.company && !this.options.localOnly) {
      this.serverCookie = new ServerCookie(options, this.company, signal);
      this.restored = this.restoreIdentity(this.serverCookie);
    }
  }

  private async restoreIdentity(cookie: ServerCookie) {
    const { epoch } = this;
    const { exchangeId, refreshed } = this.identity;
    if (exchangeId) {
      if (!refreshed) {
        void cookie.seed(exchangeId);
      }
      return;
    }
    const token = await cookie.restore();
    if (!token || cookie !== this.serverCookie || epoch !== this.epoch) {
      return;
    }
    const { promise, resolve } = Promise.withResolvers<null>();
    this.identity.set("sscRefreshed", true);
    this.identify(
      { $exchange_id: token, sscRefreshed: true },
      { callback: () => resolve(null) }
    );
    await promise;
  }

  private startSession() {
    const { controller, restored } = this;
    if (controller && !this.options.localOnly) {
      void this.openSession(controller.signal, restored);
    }
  }

  private async openSession(
    signal: AbortSignal,
    restored: Promise<void> | undefined
  ) {
    await restored;
    const { company, epoch, identity } = this;
    if (signal.aborted || !company || (identity.sessionId && identity.known)) {
      return;
    }
    const identifiers = readIdentifiers(this.options.identifiers ?? []);
    if (Object.keys(identifiers).length === 0) {
      return;
    }
    try {
      const session = await createSession(
        signal,
        company,
        identifiers,
        identity.exchangeId
      );
      if (
        signal.aborted ||
        epoch !== this.epoch ||
        !session.id ||
        identity.known ||
        Object.keys(session.matches).length === 0
      ) {
        return;
      }
      identity.set("klSessionId", session.id);
      this.identify({
        $exchange_id: session.token,
        klSessionId: session.id,
      });
      saveMatches(session.matches);
    } catch {
      // Recognition is optional. The visit goes on without it.
    }
  }
}
