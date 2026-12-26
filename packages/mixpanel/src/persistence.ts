import { fieldsOf, isNumber } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import {
  cookieArea,
  forgetCookie,
  isUsable,
  localArea,
  removeCookie,
} from "./areas.js";
import type { Area, CookieScope } from "./areas.js";
import { merge, present } from "./encoding.js";
import { redact, referringDomain, searchDetails } from "./environment.js";
import { dropQueued, queueKeys, queueUpdate } from "./profile-queue.js";
import type { Operation } from "./profile-queue.js";

export interface PersistenceConfig {
  cookie_domain: string;
  cookie_expiration: number;
  cross_site_cookie: boolean;
  cross_subdomain_cookie: boolean;
  disable_persistence: boolean;
  persistence: string;
  persistence_name: string;
  secure_cookie: boolean;
  token: string;
}
const reserved = new Set<string>([
  ...Object.values(queueKeys),
  "$people_distinct_id",
  "__alias",
  "__timers",
]);
const nowhere: Area = {
  parse: () => {
    // Nothing was stored.
  },
  read: () => null,
  remove: () => {
    // Nothing is stored here.
  },
  write: () => {
    // The properties stay in memory.
  },
};

const scopeOf = (config: PersistenceConfig): CookieScope => ({
  crossSite: config.cross_site_cookie,
  crossSubdomain: config.cross_subdomain_cookie,
  domain: config.cookie_domain,
  secure: config.secure_cookie,
});

/** The properties that Mixpanel keeps between pages, in one cookie or storage entry. */
export class Persistence {
  readonly name: string;
  props: Fields = {};
  readonly #signal: AbortSignal;
  readonly #type: string;
  #area: Area | undefined;
  #closed = true;
  #days: number;
  #defaultDays: number;
  #disabled: boolean;
  #scope: CookieScope;
  #storage = nowhere;

  /** Once the signal aborts, the stored entry is neither read nor changed. */
  constructor(config: PersistenceConfig, signal: AbortSignal) {
    this.#signal = signal;
    this.name = config.persistence_name
      ? `mp_${config.persistence_name}`
      : `mp_${config.token}_mixpanel`;
    this.#type = config.persistence;
    this.#days = config.cookie_expiration;
    this.#defaultDays = config.cookie_expiration;
    this.#disabled = config.disable_persistence;
    this.#scope = scopeOf(config);
  }

  /** Apply changed options. The entry moves when its cookie scope changes. */
  update_config(config: PersistenceConfig) {
    this.#days = config.cookie_expiration;
    this.#defaultDays = config.cookie_expiration;
    this.#disabled = config.disable_persistence;
    this.#select();
    const scope = scopeOf(config);
    if (JSON.stringify(scope) !== JSON.stringify(this.#scope)) {
      this.remove();
      this.#scope = scope;
      this.save();
    }
  }

  close() {
    if (!this.#closed) {
      this.#closed = true;
      this.#select();
    }
  }

  open() {
    if (!this.#closed) {
      return;
    }
    this.#closed = false;
    if (!this.#area) {
      const pending = this.props;
      this.props = {};
      const local = this.#type === "localStorage" && isUsable("localStorage");
      this.#area = local ? localArea : cookieArea;
      this.#storage = this.#area;
      this.load();
      Object.assign(this.props, pending);
      this.#storage = nowhere;
      // Take over an entry that an earlier configuration kept in the other area.
      const earlier = (local ? cookieArea : localArea).parse(this.name);
      if (earlier) {
        this.register_once(earlier);
      }
      this.purge();
    }
    this.#select();
  }

  #select() {
    if (this.#disabled || this.#closed) {
      this.#storage = nowhere;
      this.remove();
    } else {
      this.#storage = this.#area ?? nowhere;
      this.save();
    }
  }

  /** Delete the entry from every area. The properties stay in memory. */
  purge() {
    if (this.#signal.aborted) {
      return;
    }
    removeCookie(this.name, this.#scope.domain);
    localArea.remove(this.name);
  }
  /** Delete the entry after a refusal, also what another cookie domain keeps. */
  forget() {
    this.purge();
    forgetCookie(this.name, this.#scope.domain);
  }

  load() {
    if (this.#signal.aborted) {
      return;
    }
    const stored = this.#storage.parse(this.name);
    if (stored) {
      this.props = stored;
    }
  }

  save() {
    if (this.#signal.aborted) {
      return;
    }
    this.#storage.write(this.name, JSON.stringify(this.props), {
      ...this.#scope,
      days: this.#days,
    });
  }

  remove() {
    if (this.#signal.aborted) {
      return;
    }
    const { domain } = this.#scope;
    this.#area?.remove(this.name, { domain });
    this.#area?.remove(this.name, { crossSubdomain: true, domain });
  }

  clear() {
    this.remove();
    this.props = {};
  }

  /** The stored properties that belong in every event. */
  properties(): Fields {
    this.load();
    return Object.fromEntries(
      Object.entries(this.props).filter(([key]) => !reserved.has(key))
    );
  }

  get(name: string) {
    this.load();
    return this.props[name];
  }

  register(properties: Fields, days?: number) {
    this.#days = days ?? this.#defaultDays;
    this.load();
    Object.assign(this.props, merge(properties));
    this.save();
    return true;
  }

  register_once(properties: Fields, initial: Value = "None", days?: number) {
    this.#days = days ?? this.#defaultDays;
    this.load();
    for (const [key, value] of Object.entries(properties)) {
      if (!Object.hasOwn(this.props, key) || this.props[key] === initial) {
        this.props[key] = value;
      }
    }
    this.save();
    return true;
  }

  unregister(name: string) {
    this.load();
    if (name in this.props) {
      Reflect.deleteProperty(this.props, name);
      this.save();
    }
  }

  update_search_keyword(referrer: string) {
    this.register(searchDetails(referrer));
  }

  update_referrer_info(referrer: string) {
    const address = redact(referrer);
    this.register_once(
      {
        $initial_referrer: address || "$direct",
        $initial_referring_domain: referringDomain(address) || "$direct",
      },
      ""
    );
  }

  get_cross_subdomain() {
    return this.#scope.crossSubdomain;
  }

  referrerInfo() {
    const { $initial_referrer, $initial_referring_domain } = this.props;
    return present({ $initial_referrer, $initial_referring_domain });
  }

  queue(operation: Operation, update: Fields) {
    queueUpdate(this.props, operation, update);
    this.save();
  }

  queued(operation: Operation) {
    return this.get(queueKeys[operation]);
  }

  unqueue(operation: Operation, changes: Fields) {
    dropQueued(this.props, operation, changes);
    this.save();
  }

  startTimer(event: string) {
    const timers = fieldsOf(this.get("__timers"));
    timers[event] = Date.now();
    this.props.__timers = timers;
    this.save();
  }

  /** Read and forget the start time of an event. */
  takeTimer(event: string) {
    const timers = fieldsOf(this.get("__timers"));
    const started = timers[event];
    if (started !== undefined) {
      Reflect.deleteProperty(timers, event);
      this.save();
    }
    return isNumber(started) ? started : undefined;
  }
}
