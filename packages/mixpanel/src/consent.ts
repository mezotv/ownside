import type { Fields } from "@ownside/core/values";

import {
  cookieArea,
  forgetCookie,
  isUsable,
  localArea,
  removeCookie,
} from "./areas.js";
import type { CookieScope } from "./areas.js";
import { merge } from "./encoding.js";
import { doNotTrack } from "./environment.js";
import type { Logger } from "./logger.js";
import type { ConsentMode } from "./options.js";

export type Permission =
  | "api_calls"
  | "exempt_measurement"
  | "fetch"
  | "send"
  | "store";
type Choice = "none" | "objected" | "opted_in" | "opted_out";
type Level = "api_calls_stopped" | "blocked" | "exempt" | "full";

const permissions: Record<Level, Permission[]> = {
  api_calls_stopped: ["send", "fetch", "store"],
  blocked: [],
  exempt: ["exempt_measurement"],
  full: ["api_calls", "send", "fetch", "store"],
};
const levels: Record<ConsentMode, Record<Choice, Level>> = {
  exempt: {
    none: "exempt",
    objected: "blocked",
    opted_in: "full",
    opted_out: "exempt",
  },
  no_consent_required: {
    none: "full",
    objected: "api_calls_stopped",
    opted_in: "full",
    opted_out: "api_calls_stopped",
  },
  require_consent: {
    none: "blocked",
    objected: "blocked",
    opted_in: "full",
    opted_out: "blocked",
  },
};

export interface ConsentConfig {
  consent_mode: ConsentMode | null;
  cookie_domain: string;
  cookie_expiration: number;
  cross_site_cookie: boolean;
  cross_subdomain_cookie: boolean;
  disable_persistence: boolean;
  ignore_dnt: boolean;
  opt_out_persistence_by_default: boolean;
  opt_out_tracking_by_default: boolean;
  opt_out_tracking_cookie_prefix: string | null;
  opt_out_tracking_persistence_type: string;
  persistence: string;
  secure_cookie: boolean;
  token: string;
}
/** Options of the opt-in and opt-out methods. They override the configuration for one call. */
export interface ConsentOptions {
  clear_persistence?: boolean;
  cookie_domain?: string;
  cookie_expiration?: number | null;
  cookie_prefix?: string | null;
  cross_site_cookie?: boolean;
  cross_subdomain_cookie?: boolean;
  delete_user?: boolean;
  enable_persistence?: boolean;
  ignore_dnt?: boolean;
  persistence_type?: string;
  secure_cookie?: boolean;
  /** Replaces the `$opt_in` event. */
  track?: (
    event: string,
    properties?: Fields,
    options?: { send_immediately: boolean }
  ) => void;
  track_event_name?: string;
  track_properties?: Fields;
}
export interface ConsentHost {
  readonly config: ConsentConfig;
  readonly logger: Logger;
  /** Nothing is allowed, and no choice is stored, once this aborts. */
  readonly signal: AbortSignal;
  deleteProfile: () => void;
  /** Storage became available in a mode that needs a decision. */
  granted: () => void;
  /** Delete what earlier visits stored. */
  purge: () => void;
  setPersistence: (closed: boolean) => void;
  track: NonNullable<ConsentOptions["track"]>;
  /** Storage is no longer allowed. */
  withdrawn: () => void;
}

const defaultPrefix = "__mp_opt_in_out_";
const objectionKey = (token: string) => `__mp_objection_${token}`;
const areaOf = (type: string | undefined) =>
  type === "localStorage" ? localArea : cookieArea;
const refused = ({ ignore_dnt }: ConsentConfig, options?: ConsentOptions) =>
  !(options?.ignore_dnt ?? ignore_dnt) && doNotTrack();
const scopeOf = (config: ConsentConfig): CookieScope => ({
  crossSite: config.cross_site_cookie,
  crossSubdomain: config.cross_subdomain_cookie,
  days: config.cookie_expiration,
  domain: config.cookie_domain,
  secure: config.secure_cookie,
});
const readChoice = (
  logger: Logger,
  {
    dnt,
    objected,
    stored,
  }: Record<"dnt" | "objected", boolean> & {
    stored: string | null;
  }
): Choice => {
  if (dnt) {
    logger.warn(
      "The browser asks sites not to track. Set ignore_dnt to send data anyway."
    );
    return "objected";
  }
  if (objected) {
    return "objected";
  }
  if (stored === "0") {
    logger.warn("The visitor opted out. Nothing is sent.");
    return "opted_out";
  }
  return stored === "1" ? "opted_in" : "none";
};

/** Replace a stored decision in the area that also holds the properties. */
const storeDecision = (
  config: ConsentConfig,
  key: string,
  value: string | null
) => {
  removeCookie(key, config.cookie_domain);
  const local = config.persistence === "localStorage";
  if (value === null) {
    if (local) {
      localArea.remove(key);
    }
    return;
  }
  areaOf(config.persistence).write(key, value, scopeOf(config));
};
const hasObjection = (config: ConsentConfig) =>
  areaOf(config.persistence).read(objectionKey(config.token)) !== null;

interface Decisions {
  clear: (options?: ConsentOptions) => void;
  hasOptedIn: (options?: ConsentOptions) => boolean;
  hasOptedOut: (options?: ConsentOptions) => boolean;
  level: () => Level;
  object: (options?: ConsentOptions) => void;
  optIn: (options?: ConsentOptions) => void;
  optOut: (options?: ConsentOptions) => void;
  start: () => void;
}

/** Tracking runs until the visitor opts out. These are Mixpanel's original opt-out options. */
const optOutDecisions = (host: ConsentHost): Decisions => {
  const { config, logger } = host;
  const keyOf = (prefix: string | null | undefined) =>
    `${prefix || defaultPrefix}${config.token}`;
  const stored = (options: ConsentOptions = {}) => {
    const key = keyOf(
      options.cookie_prefix ?? config.opt_out_tracking_cookie_prefix
    );
    const local = isUsable("localStorage");
    if (options.persistence_type) {
      return areaOf(local ? options.persistence_type : "cookie").read(key);
    }
    if (config.opt_out_tracking_persistence_type !== "localStorage") {
      return cookieArea.read(key);
    }
    return (local ? localArea.read(key) : null) ?? cookieArea.read(key);
  };
  const choice = (options?: ConsentOptions) =>
    readChoice(logger, {
      dnt: refused(config, options),
      objected: false,
      stored: stored(options),
    });
  const target = (options: ConsentOptions) => {
    const type = isUsable("localStorage")
      ? (options.persistence_type ?? config.opt_out_tracking_persistence_type)
      : "cookie";
    const days =
      options.cookie_expiration === undefined
        ? config.cookie_expiration
        : options.cookie_expiration;
    const scope: CookieScope = {
      crossSite: options.cross_site_cookie ?? config.cross_site_cookie,
      crossSubdomain:
        options.cross_subdomain_cookie ?? config.cross_subdomain_cookie,
      days: days ?? 0,
      domain: options.cookie_domain ?? config.cookie_domain,
      secure: options.secure_cookie ?? config.secure_cookie,
    };
    const prefix =
      options.cookie_prefix ?? config.opt_out_tracking_cookie_prefix;
    return { area: areaOf(type), key: keyOf(prefix), scope };
  };
  const write = (value: "0" | "1", options: ConsentOptions) => {
    const { area, key, scope } = target(options);
    area.write(key, value, scope);
    if (value === "1") {
      const track = options.track ?? host.track;
      track(options.track_event_name || "$opt_in", options.track_properties, {
        send_immediately: true,
      });
    }
  };
  const forget = (options: ConsentOptions) => {
    const { area, key, scope } = target(options);
    const { crossSubdomain, domain } = scope;
    area.remove(key, { crossSubdomain, domain });
  };
  const applyPersistence = (options: ConsentOptions) => {
    if (options.clear_persistence) {
      host.setPersistence(true);
    } else if (options.enable_persistence) {
      host.setPersistence(false);
    }
  };
  const setObjection = (objected: boolean) => {
    if (hasObjection(config) !== objected) {
      storeDecision(config, objectionKey(config.token), objected ? "1" : null);
    }
  };
  const hasOptedOut: Decisions["hasOptedOut"] = (options) =>
    ["objected", "opted_out"].includes(choice(options));
  const hasOptedIn: Decisions["hasOptedIn"] = (options) =>
    stored(options) === "1";
  const optOut: Decisions["optOut"] = (options) => {
    const settings = {
      clear_persistence: true,
      delete_user: true,
      ...options,
    };
    if (settings.delete_user) {
      host.deleteProfile();
    }
    write("0", settings);
    applyPersistence(settings);
  };
  const migrate = () => {
    const cookie = { persistence_type: "cookie" };
    const local = { persistence_type: "localStorage" };
    if (!hasOptedIn(local) && hasOptedIn(cookie)) {
      write("1", {});
    }
    if (!hasOptedOut(local) && hasOptedOut(cookie)) {
      optOut({ clear_persistence: false });
    }
    forget(cookie);
  };
  return {
    clear(options) {
      const settings = { enable_persistence: true, ...options };
      forget(settings);
      setObjection(false);
      applyPersistence(settings);
    },
    hasOptedIn,
    hasOptedOut,
    level: () => levels.no_consent_required[choice()],
    object(options) {
      optOut(options);
      setObjection(true);
    },
    optIn(options) {
      const settings = { enable_persistence: true, ...options };
      write("1", settings);
      setObjection(false);
      applyPersistence(settings);
    },
    optOut,
    start() {
      if (
        config.opt_out_tracking_persistence_type === "localStorage" &&
        isUsable("localStorage")
      ) {
        migrate();
      }
      if (hasOptedOut()) {
        applyPersistence({ clear_persistence: true });
        return;
      }
      const deniedByDefault =
        !config.consent_mode && config.opt_out_tracking_by_default;
      const legacy = cookieArea.read("mp_optout");
      if (!hasOptedIn() && (deniedByDefault || legacy)) {
        cookieArea.remove("mp_optout");
        optOut({ clear_persistence: config.opt_out_persistence_by_default });
      }
    },
  };
};

/** Storage and complete tracking wait until the visitor opts in. */
const optInDecisions = (
  mode: "exempt" | "require_consent",
  host: ConsentHost
): Decisions => {
  const { config, logger } = host;
  const key = `${config.opt_out_tracking_cookie_prefix || defaultPrefix}${config.token}`;
  const stored = () => areaOf(config.persistence).read(key);
  const choiceNow = (options?: ConsentOptions) =>
    readChoice(logger, {
      dnt: refused(config, options),
      objected: hasObjection(config),
      stored: stored(),
    });
  let current: Choice | undefined;
  const level = () => {
    current ??= readChoice(logger, {
      dnt: false,
      objected: hasObjection(config),
      stored: stored(),
    });
    return levels[mode][refused(config) ? "objected" : current];
  };
  const canStore = () => permissions[level()].includes("store");
  const purgeIfDenied = () => {
    if (!canStore()) {
      host.purge();
    }
  };
  const decide = (choice: Choice, options: ConsentOptions = {}) => {
    const before = canStore();
    const values = {
      none: null,
      objected: "0",
      opted_in: "1",
      opted_out: "0",
    };
    if (stored() !== values[choice]) {
      storeDecision(config, key, values[choice]);
    }
    const objected = choice === "objected";
    if (hasObjection(config) !== objected) {
      storeDecision(config, objectionKey(config.token), objected ? "1" : null);
    }
    current = choice;
    const after = canStore();
    if (before && !after) {
      host.withdrawn();
    }
    purgeIfDenied();
    if (!before && after) {
      host.granted();
    }
    if (choice === "opted_in" && after) {
      const track = options.track ?? host.track;
      track(options.track_event_name || "$opt_in", options.track_properties, {
        send_immediately: true,
      });
    }
  };
  return {
    clear: () => decide("none"),
    hasOptedIn: () => stored() === "1" && !hasObjection(config),
    hasOptedOut: (options) =>
      ["objected", "opted_out"].includes(choiceNow(options)),
    level,
    object: () => decide("objected"),
    optIn: (options) => decide("opted_in", options),
    optOut: () =>
      decide(
        hasObjection(config) || current === "objected"
          ? "objected"
          : "opted_out"
      ),
    start: purgeIfDenied,
  };
};

/** Delete the stored choice and objection, wherever they are. */
export const forgetChoice = ({
  cookie_domain: domain,
  opt_out_tracking_cookie_prefix: prefix,
  token,
}: Pick<
  ConsentConfig,
  "cookie_domain" | "opt_out_tracking_cookie_prefix" | "token"
>) => {
  for (const key of [
    `${prefix || defaultPrefix}${token}`,
    objectionKey(token),
  ]) {
    forgetCookie(key, domain);
    localArea.remove(key);
  }
};

/** Decide what the current consent mode and the visitor's choice allow. */
export class Consent {
  readonly mode: ConsentMode;
  readonly #config: ConsentConfig;
  readonly #decisions: Decisions;
  readonly #signal: AbortSignal;
  #isRefused = false;

  constructor(host: ConsentHost) {
    const { config, logger, signal } = host;
    const requested = config.consent_mode;
    if (requested && !Object.hasOwn(levels, requested)) {
      logger.critical(
        `Unknown consent_mode ${requested}; using "require_consent".`
      );
      this.mode = "require_consent";
    } else {
      this.mode = requested || "no_consent_required";
    }
    this.#config = config;
    this.#signal = signal;
    this.#decisions =
      this.mode === "no_consent_required"
        ? optOutDecisions(host)
        : optInDecisions(this.mode, host);
  }

  #permits(permission: Permission) {
    return permissions[this.#decisions.level()].includes(permission);
  }
  allows(permission: Permission) {
    return !this.#signal.aborted && this.#permits(permission);
  }
  get canTrack() {
    return this.allows("api_calls");
  }
  get canStore() {
    return this.allows("store");
  }
  get canFetch() {
    return this.allows("fetch");
  }
  get isExempt() {
    return this.allows("exempt_measurement");
  }
  /** This stays true after `dispose()`, so that unsent data can wait for the next page. */
  get canPersist() {
    return (
      !this.#isRefused &&
      this.#permits("store") &&
      !this.#config.disable_persistence
    );
  }

  start() {
    this.#decisions.start();
  }
  clear(options?: ConsentOptions) {
    if (!this.#signal.aborted) {
      this.#decisions.clear(options);
    }
  }
  /** End this instance's storage for good. A new grant starts another instance. */
  forget() {
    this.#isRefused = true;
    forgetChoice(this.#config);
  }
  hasOptedIn(options?: ConsentOptions) {
    return this.#decisions.hasOptedIn(options);
  }
  hasOptedOut(options?: ConsentOptions) {
    return this.#decisions.hasOptedOut(options);
  }
  object(options?: ConsentOptions) {
    if (!this.#signal.aborted) {
      this.#decisions.object(options);
    }
  }
  optIn(options?: ConsentOptions) {
    if (!this.#signal.aborted) {
      this.#decisions.optIn(options);
    }
  }
  optOut(options?: ConsentOptions) {
    if (!this.#signal.aborted) {
      this.#decisions.optOut(options);
    }
  }
}

const exemptEvents = new Set([
  "$mp_web_page_view",
  "$mp_click",
  "$mp_scroll",
  "$mp_page_leave",
]);
const exemptFields = [
  "token",
  "time",
  "mp_lib",
  "$lib_version",
  "$insert_id",
  "$mp_autocapture",
  "$os",
  "$browser",
  "$browser_version",
  "$device",
  "$referring_domain",
  "$current_url",
  "current_page_title",
  "current_domain",
  "current_url_path",
  "current_url_protocol",
  "$el_attr__href",
  "$scroll_percentage",
  "$scroll_checkpoint",
  "$max_scroll_percentage",
];
const absolute =
  /^(?<scheme>https?:\/\/)(?:[^/?#]*@)?(?<host>[^/?#]*)(?<path>[^?#]*)/iu;
const relative = /^(?![a-z][a-z0-9+.-]*:|[\\/]{2})(?<path>[^?#]*)/iu;
/** Keep the origin and path of an address. Credentials, query and fragment go. */
export const bareAddress = (address: string) => {
  const text = address.trim().replaceAll(/[\t\n\r]/gu, "");
  const [, scheme = "", host = "", path = ""] = absolute.exec(text) ?? [];
  return scheme ? scheme + host + path : relative.exec(text)?.[1];
};
/** Reduce an event to anonymous measurement, or drop it. */
export const exemptProperties = (
  event: string,
  properties: Fields
): Fields | undefined => {
  if (!exemptEvents.has(event)) {
    return;
  }
  const kept = Object.fromEntries(
    exemptFields
      .filter((name) => Object.hasOwn(properties, name))
      .map((name) => [name, properties[name]])
  );
  for (const name of ["$current_url", "$el_attr__href"]) {
    if (name in kept) {
      const address = bareAddress(String(kept[name]));
      if (address === undefined) {
        Reflect.deleteProperty(kept, name);
      } else {
        kept[name] = address;
      }
    }
  }
  const { $browser_version: version, time } = kept;
  if (version === Number(version)) {
    kept.$browser_version = Math.floor(version);
  }
  if (time === Number(time)) {
    kept.time = Math.floor(time / 3600) * 3600;
  }
  return merge(kept, { $mp_exempt: true });
};
