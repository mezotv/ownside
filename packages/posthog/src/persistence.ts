import {
  cookieBackend,
  isUsable,
  localBackend,
  memoryBackend,
  sessionBackend,
} from "./backends.js";
import type { Backend, CookieScope } from "./backends.js";
import type { Config } from "./options.js";
import {
  cookieProperties,
  identityBound,
  isInternal,
  storageGroups,
  stored,
} from "./property-names.js";
import type { StorageGroup } from "./property-names.js";
import {
  isMissing,
  isRecord,
  listOf,
  merge,
  numberOf,
  parseJson,
  recordOf,
  sameValue,
  stringify,
  textOf,
  textsOf,
} from "./values.js";
import type { Properties, Value } from "./values.js";

type Options = Pick<
  Config,
  | "cookieWinsOnConflict"
  | "cookie_expiration"
  | "cookie_persisted_properties"
  | "cross_subdomain_cookie"
  | "persistence"
  | "persistence_name"
  | "persistence_save_debounce_ms"
  | "secure_cookie"
  | "split_storage"
  | "token"
>;

const groupNames: readonly StorageGroup[] = ["flags", "surveys"];
/** State that another tab may refresh while this tab keeps its own copy. */
const sharedNames: readonly string[] = [
  ...storageGroups.flags,
  stored.sessionId,
  stored.personProperties,
  stored.facebookClick,
  stored.facebookBrowser,
];

export const storageName = ({
  persistence_name: name,
  token,
}: Pick<Options, "persistence_name" | "token">) =>
  name
    ? `ph_${name}`
    : `ph_${token.replaceAll("+", "PL").replaceAll("/", "SL").replaceAll("=", "EQ")}_posthog`;

const chooseBackend = (persistence: Options["persistence"]) => {
  const wanted: Record<Options["persistence"], Backend> = {
    cookie: cookieBackend,
    localStorage: localBackend,
    "localStorage+cookie": localBackend,
    memory: memoryBackend,
    sessionStorage: sessionBackend,
  };
  const known = Object.hasOwn(wanted, persistence);
  const first = known ? wanted[persistence] : localBackend;
  const backend =
    [first, localBackend, cookieBackend].find(isUsable) ?? memoryBackend;
  const mirrors =
    backend === localBackend && (!known || persistence !== "localStorage");
  return { backend, mirrors };
};

const cookieSubset = (props: Properties, extra: readonly string[]) =>
  Object.fromEntries(
    [...cookieProperties, ...extra]
      .filter((name) => !isMissing(props[name]) && props[name] !== "")
      .map((name) => [name, props[name]])
  );

const unsigned = (value: number) =>
  (new Uint32Array([value])[0] ?? 0).toString(36);

/** Identify the cookie that metadata describes, so a stale description is ignored. */
const fingerprint = (text: string) => {
  let first = 5381;
  let second = 2_166_136_261;
  for (let index = 0; index < text.length; index += 1) {
    // oxlint-disable-next-line unicorn/prefer-code-point -- The checksum covers UTF-16 units.
    const unit = text.charCodeAt(index);
    // oxlint-disable-next-line no-bitwise -- PostHog's checksum is defined on 32-bit integers.
    first = (33 * first) ^ unit;
    // oxlint-disable-next-line no-bitwise -- PostHog's checksum is defined on 32-bit integers.
    second = Math.imul(second ^ unit, 16_777_619);
  }
  return `${text.length.toString(36)}.${unsigned(first)}.${unsigned(second)}`;
};

const usableCookie = (text: string | null) => {
  const entries = Object.entries(recordOf(parseJson(text))).filter(
    ([name, value]) =>
      !isMissing(value) &&
      value !== "" &&
      (name !== stored.userState ||
        value === "anonymous" ||
        value === "identified")
  );
  return Object.fromEntries(entries);
};

/** A missing or damaged session must not displace a usable copy for the same visitor. */
const sessionTimes = (props: Properties) => {
  const [at, id, began] = listOf(props[stored.sessionId]);
  const activity = numberOf(at);
  const start = numberOf(began) ?? activity;
  return textOf(id)?.trim() && activity !== undefined && start !== undefined
    ? { activity, start }
    : undefined;
};
const preferLocalSession = (local: Properties, cookie: Properties) => {
  if (
    cookie[stored.distinctId] !== undefined &&
    cookie[stored.distinctId] !== local[stored.distinctId]
  ) {
    return false;
  }
  const saved = sessionTimes(local);
  const shared = sessionTimes(cookie);
  return (
    saved !== undefined &&
    (!shared ||
      saved.start > shared.start ||
      (saved.start === shared.start && saved.activity > shared.activity))
  );
};

/** Properties and internal state for one project, kept in the storage the page selected. */
export class Persistence {
  readonly name: string;
  props: Properties = {};
  #options: Options;
  #backend: Backend = memoryBackend;
  #mirrors = false;
  #disabled: boolean;
  #days = 365;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #identityDirty = false;
  #identityChanged = false;
  #identityRevision = 0;

  readonly #dirty = new Set<string>();
  /** The exact text this tab last saw under each storage name. */
  readonly #seen = new Map<string, string | null>();
  readonly #controller = new AbortController();
  readonly #grouped: boolean;
  onFlagsChanged: (() => void) | undefined;
  /** Storage is off, but the visitor has not refused, so stored data stays. */
  #held: boolean;

  constructor(
    options: Options,
    disabled: boolean,
    grouped = true,
    held = false
  ) {
    this.#options = { ...options };
    this.#disabled = disabled;
    this.#held = held && disabled;
    this.#grouped = grouped;
    this.#days = options.cookie_expiration;
    this.name = storageName(options);
    ({ backend: this.#backend, mirrors: this.#mirrors } = chooseBackend(
      options.persistence
    ));
    if (disabled) {
      if (!this.#held) {
        this.#erase();
      }
    } else {
      this.load();
      this.save();
    }
    this.#observe();
  }

  /** Distinguish a return to an earlier visitor from an uninterrupted visit. */
  get identityRevision() {
    return this.#identityRevision;
  }

  #replace(props: Properties) {
    if (props[stored.distinctId] !== this.props[stored.distinctId]) {
      this.#identityRevision += 1;
    }
    this.props = props;
  }

  get disabled() {
    return this.#disabled;
  }
  get held() {
    return this.#held;
  }
  /** The visitor decided. Remove what was held, unless storage is on again. */
  release() {
    if (this.#held) {
      this.#held = false;
      this.#erase();
    }
  }
  get isLocal() {
    return this.#backend === localBackend;
  }
  /** Whether another tab removed what this one stored. */
  get isErased() {
    return (
      (this.#held || !this.#disabled) &&
      this.#backend.kind !== "memory" &&
      this.#backend.read(this.name) === null
    );
  }
  get #splits() {
    return this.#grouped && this.isLocal && this.#options.split_storage;
  }
  get #scope(): CookieScope {
    return {
      days: this.#days,
      secure: this.#options.secure_cookie,
      shared: this.#options.cross_subdomain_cookie,
    };
  }
  get #cookieLeads() {
    return this.#mirrors && this.#options.cookieWinsOnConflict;
  }

  /** Reconcile explicit writes without letting background timers revive an old visitor. */
  reconcileRegistration() {
    if (this.#disabled || this.#backend !== cookieBackend) {
      return false;
    }
    const text = cookieBackend.read(this.name);
    // A local reset clears both the stored cookie and the observation cache.
    const previous = this.#seen.get(this.name) ?? null;
    if (text === previous) {
      return false;
    }
    // A pending identify may already have advanced beyond the last saved visitor.
    if (
      text &&
      previous &&
      recordOf(parseJson(text))[stored.distinctId] ===
        recordOf(parseJson(previous))[stored.distinctId]
    ) {
      return false;
    }
    this.load();
    this.#dirty.clear();
    this.#identityDirty = false;
    this.#identityChanged = true;
    return true;
  }

  #observe() {
    const { signal } = this.#controller;
    const flush = () => this.flush();
    window.addEventListener("beforeunload", flush, { signal });
    window.addEventListener("pagehide", flush, { signal });
    window.addEventListener(
      "storage",
      ({ key }) => {
        if (key && this.isLocal && !this.#disabled) {
          this.#adopt(key);
        }
      },
      { signal }
    );
  }

  #groupName(group: StorageGroup) {
    return `${this.name}__${group}`;
  }

  /** Read storage again. Values from the cookie win, because subdomains share it. */
  load(force = false) {
    if (this.#disabled && !force) {
      return;
    }
    const text = this.#backend.read(this.name);
    this.#seen.set(this.name, text);
    const local = recordOf(parseJson(text));
    let props = local;
    if (this.#mirrors) {
      const cookieText = cookieBackend.read(this.name);
      this.#seen.set("cookie", cookieText);
      props = this.#mergeCookie(local, cookieText);
    }
    this.#replace(props);
    if (this.#splits) {
      for (const group of groupNames) {
        const name = this.#groupName(group);
        const groupText = localBackend.read(name);
        this.#seen.set(name, groupText);
        Object.assign(this.props, recordOf(parseJson(groupText)));
      }
    }
  }

  #mergeCookie(local: Properties, text: string | null) {
    const cookie = usableCookie(text);
    if (
      !this.#options.cookieWinsOnConflict ||
      Object.keys(cookie).length === 0
    ) {
      return merge(local, cookie);
    }
    const described = this.#describedProperties(text);
    const props = { ...local };
    const hasIdentity =
      stored.distinctId in cookie || stored.userState in cookie;
    for (const name of [...cookieProperties, ...described.names]) {
      const identity = name === stored.distinctId || name === stored.userState;
      const removed = !(name in cookie) && (hasIdentity || !identity);
      const kept =
        !described.valid && (props[name] === false || props[name] === 0);
      if (removed && !kept) {
        Reflect.deleteProperty(props, name);
      }
    }
    const next = merge(props, cookie);
    if (preferLocalSession(local, cookie)) {
      next[stored.sessionId] = local[stored.sessionId];
    }
    const changed =
      hasIdentity &&
      (next[stored.distinctId] !== local[stored.distinctId] ||
        (next[stored.userState] ?? "anonymous") !==
          (local[stored.userState] ?? "anonymous"));
    if (changed) {
      Persistence.#dropIdentity(next, cookie);
      this.#identityChanged = !isMissing(local[stored.distinctId]);
    }
    return next;
  }

  /** Remove state that belongs to the visitor another subdomain has replaced. */
  static #dropIdentity(props: Properties, cookie: Properties) {
    for (const name of [...identityBound, stored.alias]) {
      Reflect.deleteProperty(props, name);
    }
    if (cookie[stored.userState] === "identified") {
      props.$user_id = cookie[stored.distinctId];
      return;
    }
    Reflect.deleteProperty(props, "$user_id");
    Reflect.deleteProperty(props, stored.groups);
    Reflect.deleteProperty(props, stored.groupProperties);
  }

  #describedProperties(text: string | null) {
    const description = recordOf(
      parseJson(cookieBackend.read(`${this.name}_cpm`))
    );
    const valid = Boolean(text) && description.f === fingerprint(text ?? "");
    return { names: valid ? textsOf(description.p) : [], valid };
  }

  /** Take in a cookie that another subdomain changed. Report whether anything did change. */
  syncCookie() {
    if (this.#disabled || !this.#cookieLeads) {
      return false;
    }
    const text = cookieBackend.read(this.name);
    if (!text || text === this.#seen.get("cookie")) {
      return false;
    }
    this.#seen.set("cookie", text);
    const previous = this.props;
    this.#replace(this.#mergeCookie(previous, text));
    return true;
  }

  /** Report once that another subdomain replaced the visitor. */
  consumeIdentityChange() {
    const changed = this.#identityChanged;
    this.#identityChanged = false;
    return changed;
  }

  #adopt(name: string) {
    const group = groupNames.find((item) => this.#groupName(item) === name);
    if (name !== this.name && !(group && this.#splits)) {
      return;
    }
    const text = localBackend.read(name);
    if (text === this.#seen.get(name)) {
      return;
    }
    this.#seen.set(name, text);
    if (text === null) {
      return;
    }
    const incoming = recordOf(parseJson(text));
    const owner = group
      ? recordOf(parseJson(localBackend.read(this.name)))
      : incoming;
    if (!this.#ownedBy(owner)) {
      return;
    }
    let changed = false;
    for (const key of sharedNames) {
      if (key === stored.sessionId && !this.#canAdoptSession(incoming)) {
        continue;
      }
      const belongs = group
        ? storageGroups[group].includes(key)
        : !(this.#splits && storageGroups.flags.includes(key));
      const same = sameValue(this.props[key], incoming[key]);
      if (belongs && !this.#dirty.has(key) && !same) {
        changed ||= storageGroups.flags.includes(key);
        if (key in incoming) {
          this.props[key] = incoming[key];
        } else {
          Reflect.deleteProperty(this.props, key);
        }
      }
    }
    if (changed) {
      this.onFlagsChanged?.();
    }
  }

  #canAdoptSession(local: Properties) {
    return (
      this.#ownedBy(local) &&
      (!this.#cookieLeads ||
        preferLocalSession(local, usableCookie(cookieBackend.read(this.name))))
    );
  }

  #ownedBy(other: Properties) {
    const mine = this.props[stored.distinctId];
    const theirs = other[stored.distinctId];
    return isMissing(mine) || isMissing(theirs) || mine === theirs;
  }

  save() {
    if (this.#disabled) {
      return;
    }
    const delay = this.#options.persistence_save_debounce_ms;
    if (delay > 0) {
      this.#timer ??= setTimeout(() => {
        this.#timer = undefined;
        this.#write();
      }, delay);
    } else {
      this.#write();
    }
  }
  flush() {
    if (this.#timer !== undefined) {
      clearTimeout(this.#timer);
      this.#timer = undefined;
      this.#write();
    }
  }

  #write() {
    if (this.#disabled) {
      return;
    }
    this.syncCookie();
    if (this.#backend === cookieBackend && !this.#identityDirty) {
      // A delayed save must not restore a visitor replaced or removed by another tab.
      const text = cookieBackend.read(this.name);
      if (text !== this.#seen.get(this.name)) {
        const other = recordOf(parseJson(text));
        if (
          !text ||
          other[stored.distinctId] !== this.props[stored.distinctId]
        ) {
          return;
        }
        if (!this.#dirty.has(stored.sessionId)) {
          this.props[stored.sessionId] = other[stored.sessionId];
        }
      }
    }
    if (this.isLocal) {
      const names = this.#splits
        ? [this.name, ...groupNames.map((group) => this.#groupName(group))]
        : [this.name];
      for (const name of names) {
        this.#adopt(name);
      }
      const other = recordOf(parseJson(localBackend.read(this.name)));
      // Another tab may already track a different visitor. Do not overwrite that identity.
      if (!this.#identityDirty && !this.#ownedBy(other)) {
        return;
      }
    }
    const main = { ...this.props };
    if (this.#splits) {
      for (const group of groupNames) {
        const members = Object.fromEntries(
          storageGroups[group]
            .filter((name) => name in main)
            .map((name) => [name, main[name]])
        );
        for (const name of storageGroups[group]) {
          Reflect.deleteProperty(main, name);
        }
        const name = this.#groupName(group);
        if (Object.keys(members).length > 0 || this.#seen.get(name)) {
          this.#store(localBackend, name, stringify(members));
        }
      }
    }
    if (this.#store(this.#backend, this.name, stringify(main))) {
      this.#identityDirty = false;
      this.#dirty.clear();
    }
    if (this.#mirrors) {
      this.#writeCookie(main);
    }
  }

  #store(backend: Backend, name: string, text: string) {
    if (backend.read(name) === text) {
      this.#seen.set(name, text);
      return true;
    }
    const written = backend.write(name, text, this.#scope);
    if (written) {
      this.#seen.set(name, text);
    }
    return written;
  }

  #writeCookie(props: Properties) {
    const extra = this.#options.cookie_persisted_properties;
    const subset = cookieSubset(props, extra);
    if (Object.keys(subset).length === 0) {
      return;
    }
    const text = stringify(subset);
    if (this.#options.cookieWinsOnConflict) {
      const description = stringify({ f: fingerprint(text), p: extra });
      this.#store(cookieBackend, `${this.name}_cpm`, description);
    }
    this.#store(cookieBackend, this.name, text);
    this.#seen.set("cookie", text);
  }

  #erase(keepGroups = false) {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#backend.remove(this.name);
    if (this.#mirrors) {
      cookieBackend.remove(this.name);
      cookieBackend.remove(`${this.name}_cpm`);
    }
    if (this.#grouped && !keepGroups && this.isLocal) {
      for (const group of groupNames) {
        localBackend.remove(this.#groupName(group));
      }
    }
    this.#seen.clear();
  }

  clear() {
    this.#erase();
    this.#replace({});
    this.#identityDirty = true;
  }
  remove() {
    this.#erase();
  }

  /** The stored properties that belong on events. */
  properties() {
    return Object.fromEntries(
      Object.entries(this.props).filter(
        ([name, value]) =>
          !isInternal(name) && !(name === stored.sampleRate && value === null)
      )
    );
  }

  /** Read one property that another tab may have changed since this tab last saved. */
  refresh(name: string) {
    if (this.#disabled || this.#backend.kind === "memory") {
      return;
    }
    const latest = recordOf(parseJson(this.#backend.read(this.name)));
    if (name === stored.sessionId && this.#cookieLeads) {
      this.syncCookie();
      if (!this.#canAdoptSession(latest)) {
        return;
      }
    }
    const fresh = latest[name];
    if (fresh !== undefined) {
      this.props[name] = fresh;
    }
  }

  get(name: string) {
    return this.props[name];
  }
  text(name: string) {
    return textOf(this.props[name]);
  }

  #change(name: string, value?: Value) {
    if (name === stored.distinctId && this.props[name] !== value) {
      this.#identityRevision += 1;
    }
    if (name === stored.distinctId || name === stored.userState) {
      this.#identityDirty ||= this.props[name] !== value;
    }
    if (sharedNames.includes(name)) {
      this.#dirty.add(name);
    }
    if (value === undefined) {
      Reflect.deleteProperty(this.props, name);
    } else {
      this.props[name] = value;
    }
  }

  set(name: string, value: Value) {
    this.#change(name, value);
    this.save();
  }
  /** Set several properties. Report whether storage was updated. */
  register(values: Properties, days?: number) {
    this.syncCookie();
    this.#days = days ?? this.#options.cookie_expiration;
    const changed = Object.entries(values).filter(
      ([name, value]) =>
        this.props[name] !== value || isRecord(value) || Array.isArray(value)
    );
    for (const [name, value] of changed) {
      this.#change(name, value);
    }
    if (changed.length > 0) {
      this.save();
    }
    return changed.length > 0;
  }
  registerOnce(values: Properties, placeholder: Value = "None", days?: number) {
    this.syncCookie();
    this.#days = days ?? this.#options.cookie_expiration;
    const missing = Object.entries(values).filter(
      ([name]) => !(name in this.props) || this.props[name] === placeholder
    );
    for (const [name, value] of missing) {
      this.#change(name, value);
    }
    if (missing.length > 0) {
      this.save();
    }
    return missing.length > 0;
  }
  unregister(...names: string[]) {
    this.syncCookie();
    const present = names.filter((name) => name in this.props);
    for (const name of present) {
      this.#change(name);
    }
    if (present.length > 0) {
      this.save();
    }
  }

  rewrite(change: (value: Value, name: string) => Value) {
    this.syncCookie();
    for (const [name, value] of Object.entries(this.props)) {
      const next = change(value, name);
      if (!sameValue(next, value)) {
        this.#change(name, next);
      }
    }
    this.save();
  }

  startTimer(event: string, time: number) {
    this.set(stored.timers, {
      ...recordOf(this.props[stored.timers]),
      [event]: time,
    });
  }
  takeTimer(event: string) {
    const { [event]: started, ...others } = recordOf(this.props[stored.timers]);
    if (started !== undefined) {
      this.set(stored.timers, others);
    }
    return started;
  }

  setDisabled(disabled: boolean) {
    if (disabled === this.#disabled) {
      return;
    }
    this.#disabled = disabled;
    if (disabled) {
      this.#erase();
    } else {
      this.#identityDirty = true;
      this.save();
    }
  }

  /** Move to the storage that changed options select, and keep the current values. */
  configure(options: Options, disabled: boolean) {
    const previous = this.#options;
    const wasSplit = this.#splits;
    const moved =
      options.persistence !== previous.persistence ||
      options.split_storage !== previous.split_storage;
    const rescoped =
      options.cross_subdomain_cookie !== previous.cross_subdomain_cookie ||
      options.secure_cookie !== previous.secure_cookie;
    const { props } = this;
    if (moved && !this.#disabled) {
      this.#erase();
    } else if (rescoped && !this.#disabled) {
      this.#erase(wasSplit);
    }
    this.#options = { ...options };
    this.#days = options.cookie_expiration;
    if (moved) {
      ({ backend: this.#backend, mirrors: this.#mirrors } = chooseBackend(
        options.persistence
      ));
    }
    this.props = props;
    this.#identityDirty ||= moved || rescoped;
    if (disabled === this.#disabled) {
      if (moved || rescoped) {
        this.save();
      }
    } else {
      this.setDisabled(disabled);
    }
  }

  dispose() {
    this.flush();
    this.#controller.abort();
  }
}
