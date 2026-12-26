import {
  fieldsOf,
  isText,
  numberOf,
  parseValue,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { transferredVisitor } from "./cross-domain.js";
import type { Engine } from "./engine.js";
import { cookieLifetime, isId, newId, sessionLength } from "./limits.js";
import type { Message, MessageType, Start } from "./messages.js";
import { metadataMessages } from "./metadata-messages.js";
import { pageAddress } from "./page-facts.js";
import { announceUser } from "./replay-links.js";
import type { Store } from "./stores.js";
import { fits, pick, reduced, shortened } from "./visitor-record.js";
import { webViewVisitor } from "./web-view.js";

const kept = [
  "userId",
  "sessionId",
  "identity",
  "lastEventTime",
  "sessionProperties",
  "setPath",
  "restrict",
];
const temporary = ["pageviewId", "pageviewProperties"];
const lifetime = { expires: cookieLifetime };

/** The user, session and page view. The first two outlive the page. */
export class Visitor {
  readonly #engine: Engine;
  readonly #place: Store | undefined;
  #page: Fields = {};
  #sessions = 0;
  #users = 0;
  hasPageview = false;
  hasSession = false;
  hasUser = false;
  constructor(engine: Engine, place?: Store) {
    this.#engine = engine;
    this.#place = place;
  }
  get #store() {
    const { cookies, local, settings } = this.#engine;
    const chosen =
      settings.metadataStorage === "localstorage" ? local : cookies;
    return this.#place ?? chosen;
  }
  get #key() {
    return `_hp5_meta.${this.#engine.envId}`;
  }
  get #timeKey() {
    return `_hp5_let.${this.#engine.envId}`;
  }
  get isReady() {
    return this.hasUser && this.hasSession && this.hasPageview;
  }
  get record(): Fields {
    const stored = fieldsOf(this.#store.get(this.#key));
    const time = this.#storedTime();
    return {
      ...stored,
      ...(time && Object.keys(stored).length > 0 && { lastEventTime: time }),
      ...this.#page,
    };
  }
  get userId() {
    return textOf(this.record.userId);
  }
  get sessionId() {
    return textOf(this.record.sessionId);
  }
  get identity() {
    return textOf(this.record.identity);
  }
  get lastEventTime() {
    return this.#storedTime() ?? numberOf(this.record.lastEventTime);
  }
  get pageProperties() {
    return fieldsOf(fieldsOf(this.record.pageviewProperties).properties);
  }
  /** Whether this browser accepts what Heap needs to store. */
  canStore() {
    const key = `_hp2_hld${newId()}`;
    try {
      this.#store.set(key, "test");
      const isStored = Boolean(this.#store.get(key));
      if (isStored) {
        this.#store.remove(key);
      }
      return isStored;
    } catch {
      return false;
    }
  }
  update(changes: Fields) {
    if (this.#engine.isStopped) {
      return;
    }
    const { record } = this;
    const before = numberOf(record.lastEventTime) ?? 0;
    const merged = { ...pick(record, kept), ...pick(changes, kept) };
    const { lastEventTime: time, ...rest } = merged;
    const latest = numberOf(time);
    const next: Fields = rest;
    if (latest && latest >= before && !this.#storeTime(latest)) {
      next.lastEventTime = latest;
    }
    this.#write(next);
    this.#page = { ...pick(record, temporary), ...pick(changes, temporary) };
    this.#engine.classic.update(merged);
  }
  touch(time: number) {
    if (!this.#storeTime(time) && !this.#engine.isStopped) {
      this.#write({ ...pick(this.record, kept), lastEventTime: time });
    }
    this.#engine.classic.touch(time);
    this.#engine.contentsquare.extendSession();
  }
  setPageProperties(properties: Fields) {
    this.update({
      pageviewProperties: {
        ...fieldsOf(this.record.pageviewProperties),
        properties,
      },
    });
  }
  clearPage() {
    this.#page = {};
    this.hasPageview = false;
  }
  /** Forget the visitor. The next message creates a new one. */
  clear() {
    this.remove();
    this.#page = {};
    this.hasSession = false;
    this.hasUser = false;
  }
  remove() {
    this.#store.remove(this.#key);
    this.#store.remove(this.#timeKey);
  }
  isExpired() {
    if (webViewVisitor(this.#engine)) {
      return false;
    }
    const time = numberOf(this.record.lastEventTime);
    return !time || time + sessionLength < Date.now();
  }
  /** Take the visitor from a decorated link or from the app around a web view. */
  adopt() {
    const { envId } = this.#engine;
    const linked = transferredVisitor();
    if (linked?.envId === envId && linked.userId && linked.sessionId) {
      this.#take(linked, Number(linked.time));
    }
    const app = webViewVisitor(this.#engine);
    if (app) {
      this.#take(app, Date.now());
    }
  }
  ensure(start?: Start) {
    this.ensureUser(start);
    this.ensureSession(start);
    this.ensurePageview(start);
  }
  ensureUser(start?: Start, identity?: string) {
    const { eventProperties, pipeline, queue, settings } = this.#engine;
    const { userId } = this;
    if (userId && isId(userId)) {
      this.hasUser = true;
      announceUser(this.#engine, userId, false);
      return;
    }
    if (settings.clearEventPropertiesOnNewUser) {
      eventProperties.clear();
    }
    this.hasUser = false;
    this.hasSession = false;
    this.hasPageview = false;
    const id = newId();
    if (identity) {
      pipeline.identify(identity, id);
    }
    this.#create("meta_user", id, start);
    queue.release();
    announceUser(this.#engine, id, true);
    this.#users += 1;
    this.#report("metadataTelemetry - new user created", this.#users);
  }
  ensureSession(start?: Start) {
    if (!this.hasUser) {
      return;
    }
    const { sessionId, sessionProperties } = this.record;
    const session = fieldsOf(sessionProperties);
    if (
      !this.isExpired() &&
      sessionId &&
      isId(sessionId) &&
      sessionId === session.id &&
      session.time
    ) {
      this.hasSession = true;
      return;
    }
    this.hasSession = false;
    if (this.#engine.adapters.hasStarted) {
      this.clearPage();
      this.#engine.adapters.rerun();
    }
    this.#create("meta_session", newId(), start);
    this.#engine.queue.release();
    this.#sessions += 1;
    this.#report("medatadaTelemetry - new session created", this.#sessions);
  }
  ensurePageview(start?: Start) {
    if (!this.hasUser || !this.hasSession) {
      return;
    }
    const { pageviewId } = this.record;
    this.hasPageview = Boolean(pageviewId) && isId(pageviewId);
    if (!this.hasPageview) {
      this.#create("meta_pageview", newId(), start);
    }
  }
  /** Keep what the first messages say about the user, session and page view. */
  accept(messages: readonly Message[]) {
    if (this.isReady) {
      return;
    }
    const changes: Fields = {};
    const types = new Set<MessageType>();
    for (const { data, id, type } of messages) {
      types.add(type);
      const lastEventTime = numberOf(data.time) ?? 0;
      if (type === "meta_user") {
        changes.userId = id;
        if (this.#engine.settings.restrictCookiesToSubdomain) {
          changes.restrict = true;
        }
      } else if (type === "meta_session") {
        const sessionProperties = data.session_info;
        Object.assign(changes, { lastEventTime, sessionId: id });
        changes.sessionProperties = sessionProperties;
      } else {
        const pageviewProperties = data.pageview_info;
        Object.assign(changes, { lastEventTime, pageviewId: id });
        changes.pageviewProperties = pageviewProperties;
      }
    }
    this.update(changes);
    this.hasUser ||= types.has("meta_user");
    this.hasSession ||= types.has("meta_session");
    this.hasPageview ||= types.has("meta_pageview");
  }
  /** A path from `setPath` that was meant for one page view only. */
  forgetPath() {
    if (fieldsOf(this.record.setPath).lifespan === "onNextPageviewOnly") {
      this.update({ setPath: {} });
    }
  }
  /** Remember whether the cookies belong to this host or to the whole site. */
  markRestricted(isRestricted: boolean) {
    if (isRestricted) {
      this.update({ restrict: true });
      return;
    }
    const { restrict, ...rest } = fieldsOf(this.#store.get(this.#key));
    if (Object.keys(rest).length > 0 || restrict) {
      this.#write(rest);
    }
  }

  #create(type: MessageType, id: string, start?: Start) {
    this.#engine.pipeline.announce(
      metadataMessages(this.#engine, type, id, start)
    );
  }
  #report(name: string, count: number) {
    if (count > 2) {
      this.#engine.logger.warn(`Heap: ${name} more than twice`, { count });
      this.#engine.telemetry.record(`${name} more than twice`, {
        count,
        url: pageAddress(this.#engine),
      });
    }
  }
  #take(source: Fields, time: number) {
    const { identity, sessionId, userId } = source;
    this.update({
      identity,
      lastEventTime: Date.now(),
      sessionId,
      sessionProperties: { id: sessionId, time },
      userId,
    });
    this.hasUser = true;
    this.hasSession = true;
    announceUser(this.#engine, String(userId), false);
  }
  #storedTime() {
    const value = this.#store.get(this.#timeKey);
    const time = isText(value) ? numberOf(parseValue(value)) : numberOf(value);
    return time || undefined;
  }
  #storeTime(time: Value) {
    const options = { ...lifetime, isPlain: true };
    this.#store.set(this.#timeKey, String(time), options);
    return this.#storedTime() === time;
  }
  #write(record: Fields) {
    const versions = [fits, shortened, reduced];
    const isStored = versions.some((change) =>
      this.#store.set(this.#key, change(record, this.#engine.logger), lifetime)
    );
    if (!isStored) {
      this.#engine.logger.error("Heap could not store the visitor");
    }
  }
}
