import { isCallable } from "@ownside/core/callable";
import { randomId } from "@ownside/core/crypto";
import { whenParsed } from "@ownside/core/page";
import { isFields, isPresent, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { startAutocapture } from "./autocapture.js";
import { Consent, exemptProperties } from "./consent.js";
import type { ConsentOptions, Permission } from "./consent.js";
import { Delivery } from "./delivery.js";
import type { SendOptions } from "./delivery.js";
import { merge } from "./encoding.js";
import {
  campaign,
  clickIds,
  completeCampaign,
  eventProperties,
  isCrawler,
  pageProperties,
} from "./environment.js";
import { VisualExperiments } from "./experiments.js";
import { Flags } from "./flags.js";
import { Group } from "./group.js";
import type { GroupId } from "./group.js";
import { helpers } from "./helpers.js";
import { Hooks } from "./hooks.js";
import { trackForms, trackLinks } from "./interactions.js";
import type { InteractionArguments } from "./interactions.js";
import { createLogger } from "./logger.js";
import { defaultRoutes, defaults, libraryVersion } from "./options.js";
import type {
  Callback,
  Channel,
  Hook,
  HookName,
  MixpanelConfig,
  MixpanelSettings,
  Route,
} from "./options.js";
import { People } from "./people.js";
import { Persistence } from "./persistence.js";
import type { ProfileHost } from "./profile.js";
import { drainQueue } from "./queue.js";
import type { QueueItem } from "./queue.js";
import { forgetRecordings } from "./recorder.js";
import { fetchSettings } from "./remote-settings.js";
import { Replays } from "./replays.js";
import { forgetTab, openTab, readTab, tabNameOf } from "./tab-id.js";

export type MixpanelOptions = Partial<MixpanelSettings<Mixpanel>>;
export interface TrackOptions {
  /** Skip the batch. */
  send_immediately?: boolean;
  /** `sendBeacon` survives a page change. Any value skips the batch. */
  transport?: string;
}
interface InternalOptions extends TrackOptions {
  /** A transport that keeps the event in its batch when batching is on. */
  sendWith?: string | undefined;
  skipHooks?: boolean;
}
export interface RegisterOptions {
  days?: number | undefined;
  /** False keeps the properties in memory for this page only. */
  persistent?: boolean;
}
export type PersistOptions = RegisterOptions | number;
/** Callbacks for updates that waited for an identity, by operation. */
type IdentifyCallbacks = (Callback | undefined)[];

export interface MixpanelHost {
  /** Create another instance on the page. */
  create?: (
    token: string,
    options?: MixpanelOptions,
    name?: string
  ) => Mixpanel | undefined;
  readonly signal: AbortSignal;
  readonly source: "module" | "snippet";
}

const nothing = () => {
  // The caller did not ask for the result.
};
const readPersistOptions = (options: Value) => {
  if (!isFields(options)) {
    const days = isPresent(options) ? Number(options) : undefined;
    return { days, persistent: true };
  }
  const { days, persistent = true } = options;
  return {
    days: days === undefined ? undefined : Number(days),
    persistent: Boolean(persistent),
  };
};
const isDays = (options: PersistOptions): options is number =>
  Number(options) === options;
const valueOf = (options: PersistOptions | undefined): Value =>
  options === undefined || isDays(options) ? options : { ...options };

/** One Mixpanel project on the page. The methods have the names that Mixpanel documents. */
export class Mixpanel {
  readonly __loaded = true;
  readonly config: MixpanelConfig<Mixpanel>;
  readonly cookie: Persistence;
  readonly DEFAULT_API_ROUTES = defaultRoutes;
  readonly experiments: ReturnType<VisualExperiments["start"]>;
  readonly flags: Flags;
  readonly people: People;
  readonly persistence: Persistence;
  readonly SDK_VERSION = libraryVersion;
  readonly #consent: Consent;
  readonly #delivery: Delivery;
  readonly #groups = new Map<string, Group>();
  readonly #hooks: Hooks;
  readonly #host: MixpanelHost;
  readonly #logger;
  readonly #profileHost: ProfileHost;
  readonly #replays: Replays;
  #autocapture: AbortController | undefined;
  #disabled = false;
  #disabledEvents: string[] = [];
  #heldIdentity: [string, IdentifyCallbacks] | undefined;
  #isIdentified = false;
  #isOpen = false;
  #mayTrigger = true;
  #memory: Fields = {};
  #recordingCheck: Promise<void> | undefined;
  #settings: Promise<void> | undefined;
  #tab: string | null = null;

  constructor(
    host: MixpanelHost,
    token: string,
    options: MixpanelOptions = {},
    name = "mixpanel"
  ) {
    this.#host = host;
    const { signal } = host;
    const base = defaults<Mixpanel>();
    const host_name = options.api_host ?? base.api_host;
    this.#logger = createLogger(() => this.config.debug);
    this.#hooks = new Hooks({
      report: (message) => this.#report(message),
      warn: (message) => this.#logger.critical(message),
    });
    this.config = {
      ...base,
      api_payload_format: host_name.includes(".mixpanel.com")
        ? "json"
        : "base64",
      ...options,
      callback_fn: `${name === "mixpanel" ? name : `mixpanel.${name}`}._jsc`,
      name,
      token,
    };
    this.#applyConfig(options);
    const { config } = this;
    const report = this.#report.bind(this);
    const property = this.get_property.bind(this);
    this.#consent = new Consent({
      config,
      deleteProfile: () => {
        if (this.#isIdentified) {
          this.people.delete_user();
          this.people.clear_charges();
        }
      },
      granted: () => this.#grant(),
      logger: this.#logger,
      purge: () => this.#purge(),
      setPersistence: (closed) => this.#setPersistence(closed),
      signal,
      track: (event, properties, settings) => {
        this.track(event, properties, settings);
      },
      withdrawn: () => {
        this.stop_batch_senders();
        this.flags.reset();
        this.persistence.close();
        this.#replays.stop();
      },
    });
    const consent = this.#consent;
    this.#delivery = new Delivery({
      config,
      consent,
      endpoint: (channel, route) => this.#endpoint(channel, route),
      hooks: this.#hooks,
      logger: this.#logger,
      report,
      signal,
    });
    this.#replays = new Replays({
      config,
      consent,
      endpoint: () => this.#endpoint("record", "record"),
      identify: (id) => this.identify(id),
      logger: createLogger(() => this.config.debug, "recorder"),
      property,
      report,
      signal,
      tabId: () => this.#tab,
    });
    const mayStore = consent.canStore;
    if (mayStore) {
      this.#delivery.open();
    }
    this.persistence = new Persistence(config, signal);
    this.cookie = this.persistence;
    if (mayStore) {
      this.persistence.open();
    }
    const experiments = new VisualExperiments({
      config,
      flags: () => this.flags.get_all_variants_sync(),
      logger: createLogger(() => this.config.debug, "experiments"),
      report: (flag, variant) => this.flags.reportVisual(flag, variant),
      signal,
    });
    this.flags = new Flags({
      config,
      consent,
      endpoint: () => this.#endpoint("flags", "flags"),
      logger: createLogger(() => this.config.debug, "flags"),
      observer: experiments,
      property,
      setFlags: (flags) => this.set_config({ flags }),
      signal,
      track: (event, properties) => {
        this.track(event, properties);
      },
    });
    this.experiments = experiments.start();
    this.#profileHost = {
      config,
      consent,
      isIdentified: () => this.#isIdentified,
      logger: this.#logger,
      persistence: this.persistence,
      sendGroup: (update, done) =>
        this.#delivery.send("groups", update, {}, done),
      sendPerson: (update, done) =>
        this.#delivery.send("people", update, {}, done),
      toString: () => this.toString(),
    };
    this.people = new People(this.#profileHost);
    consent.start();
    if (mayStore) {
      this.#start();
    } else if (consent.isExempt) {
      this.#loadSettings();
    }
    this.#isOpen = true;
    this.#capture();
    this.#rememberFirstTouch();
    window.dispatchEvent(
      new CustomEvent("$mp_sdk_to_extension_event", {
        detail: {
          info: helpers.info,
          instance: this,
          name,
          source: host.source,
          token,
        },
      })
    );
  }

  /** Finish the setup. This runs after the queue of the page snippet. */
  finishSetup() {
    const { config } = this;
    config.loaded(this);
    this.#rememberSource();
    this.people.set_once(this.persistence.referrerInfo());
    if (config.store_google && config.stop_utm_persistence) {
      for (const name of Object.keys(completeCampaign())) {
        this.unregister(name);
      }
    }
  }

  init(token: string, options?: MixpanelOptions, name?: string) {
    if (name === undefined) {
      this.#report("You must name your new library: init(token, config, name)");
      return;
    }
    if (name === "mixpanel") {
      this.#report(
        "You must initialize the main mixpanel object right after you include the Mixpanel js snippet"
      );
      return;
    }
    return this.#host.create?.(token, options, name);
  }

  // Set up and storage

  #start() {
    if (!this.get_distinct_id()) {
      this.#createDevice();
    }
    this.flags.start();
    if (this.#consent.canPersist) {
      this.#tab = openTab(this.#name, this.#host.signal);
    }
    const mode = this.config.remote_settings_mode;
    this.#recordingCheck =
      mode === "fallback" || mode === "strict"
        ? this.#recordWithSettings()
        : this.#record();
  }
  async #recordWithSettings() {
    await this.#loadSettings();
    await this.#record();
  }
  async #record(force = false) {
    if (this.#consent.canStore && !this.#host.signal.aborted) {
      await this.#replays.start(force);
    }
  }
  #createDevice() {
    const id = randomId();
    this.register_once({ $device_id: id, distinct_id: `$device:${id}` }, "");
  }
  get #name() {
    return tabNameOf(this.config);
  }
  #grant() {
    if (!this.#delivery.isBatching) {
      this.#delivery.open();
    }
    this.persistence.open();
    this.#start();
    const held = this.#heldIdentity;
    this.#heldIdentity = undefined;
    if (held) {
      const [id, callbacks] = held;
      this.identify(id, ...callbacks);
    }
    this.#rememberFirstTouch();
    this.people.set_once(this.persistence.referrerInfo());
  }
  #purge() {
    this.persistence.purge();
    this.#delivery.forget();
    this.#tab = null;
    forgetTab(this.#name);
    this.flags.purge();
  }
  #setPersistence(closed: boolean) {
    if (closed) {
      this.persistence.close();
      this.stop_batch_senders();
      this.#replays.stop();
    } else {
      this.persistence.open();
      this.#delivery.restart();
    }
  }
  /** Stop everything and delete what this instance stored. */
  async forget() {
    this.#delivery.stop();
    const recordings = forgetRecordings(
      this.config.token,
      this.#tab ?? readTab(this.#name),
      this.#replays.stop("forget")
    );
    // At once, so that a new grant cannot find or lose anything.
    this.#purge();
    this.persistence.forget();
    this.persistence.clear();
    this.#memory = {};
    this.#consent.forget();
    await recordings;
  }
  /** Send every waiting event and wait for the replies. */
  async flush() {
    await this.#delivery.flush();
  }

  #loadSettings() {
    this.#settings ??= this.#applySettings();
    return this.#settings;
  }
  async #applySettings() {
    const mode = this.config.remote_settings_mode;
    if (mode !== "strict" && mode !== "fallback") {
      return;
    }
    const settings = await fetchSettings(
      {
        endpoint: this.#endpoint("settings", "settings"),
        logger: this.#logger,
        token: this.config.token,
      },
      this.#host.signal
    );
    if (settings) {
      // SAFETY: Only names of known options are left, and Mixpanel checks their values.
      this.set_config(settings as MixpanelOptions);
    } else if (mode === "strict") {
      this.set_config({ record_sessions_percent: 0 });
      this.#mayTrigger = false;
    }
  }

  #rememberFirstTouch() {
    if (this.config.skip_first_touch_marketing) {
      return;
    }
    const first = Object.fromEntries(
      Object.entries(completeCampaign()).map(([key, value]) => [
        `initial_${key}`,
        value,
      ])
    );
    if (Object.values(first).some(Boolean)) {
      this.people.set_once(first);
    }
  }
  #rememberSource() {
    const { save_referrer, stop_utm_persistence, store_google } = this.config;
    this.persistence.update_search_keyword(document.referrer);
    if (store_google && !stop_utm_persistence) {
      this.register(campaign());
    }
    if (save_referrer) {
      this.persistence.update_referrer_info(document.referrer);
    }
  }

  #capture() {
    this.#autocapture?.abort();
    if (this.#host.signal.aborted) {
      return;
    }
    this.#autocapture = new AbortController();
    startAutocapture(
      {
        config: this.config,
        isHeatmap: () => this.#replays.isHeatmap(),
        logger: this.#logger,
        track: (event, properties, transport) => {
          this.#track(event, properties, { sendWith: transport });
        },
        trackPage: (properties) => Boolean(this.track_pageview(properties)),
      },
      AbortSignal.any([this.#host.signal, this.#autocapture.signal])
    );
  }

  /** Run a call in the form that the page snippet queues, or a function with this instance. */
  push(item: QueueItem) {
    drainQueue(this, this, [item]);
  }

  // Events

  /** Send an event. Returns what was sent, or false. */
  track(
    event?: string,
    properties?: Fields | null,
    options?: TrackOptions | Callback | null,
    done?: Callback
  ) {
    if (isCallable(options)) {
      return this.#track(event, properties, {}, done ?? options);
    }
    return this.#track(event, properties, { ...options }, done);
  }
  #track(
    event: string | undefined,
    details: Fields | null | undefined,
    options: InternalOptions = {},
    done: Callback = nothing
  ): Fields | false | undefined {
    const { isExempt } = this.#consent;
    if (!(isExempt || this.#consent.canTrack)) {
      done(0);
      return;
    }
    const before = options.skipHooks
      ? [event, details]
      : this.#hooks.run("before_track", event, details);
    if (!before) {
      return;
    }
    const [name] = before;
    if (name === undefined) {
      this.#report("No event name provided to mixpanel.track");
      return;
    }
    if (this.#isDisabled(name)) {
      done(0);
      return;
    }
    const own = isFields(before[1]) ? before[1] : {};
    const result = this.#hooks.run(
      "on_track",
      name,
      this.#describe(String(name), own)
    );
    if (!result) {
      return;
    }
    const [final, described] = result;
    const all = isFields(described) ? described : {};
    const sent = isExempt ? exemptProperties(String(final), all) : all;
    if (!sent) {
      done(0);
      return;
    }
    this.#checkTriggers(String(final), sent);
    const settings: SendOptions = {
      exempt: isExempt,
      immediate:
        Boolean(options.send_immediately || options.transport) || isExempt,
      skipHooks: isExempt || Boolean(options.skipHooks),
      transport: options.transport ?? options.sendWith,
    };
    const payload = { event: final, properties: sent };
    const accepted = this.#delivery.send("events", payload, settings, done);
    this.flags.onEvent(String(final), sent);
    return accepted;
  }

  /** Everything that an event carries. */
  #describe(event: string, own: Fields) {
    const { mp_loader, property_blacklist, token, track_marketing } =
      this.config;
    const properties = merge(own, { token });
    const started = this.persistence.takeTimer(event);
    if (started !== undefined) {
      properties.$duration = Number(((Date.now() - started) / 1000).toFixed(3));
    }
    this.#rememberSource();
    const described = merge(
      eventProperties({ mp_loader }),
      track_marketing ? { ...campaign(), ...clickIds() } : {},
      this.persistence.properties(),
      this.#memory,
      this.#replays.properties(),
      properties
    );
    if (Array.isArray(property_blacklist)) {
      for (const name of property_blacklist) {
        Reflect.deleteProperty(described, name);
      }
    } else {
      this.#report("Invalid value for property_blacklist config");
    }
    return described;
  }
  async #checkTriggers(event: string, properties: Fields) {
    if (this.#recordingCheck) {
      await this.#recordingCheck;
      if (this.#mayTrigger) {
        this.#replays.onEvent(event, properties);
      }
    }
  }
  #isDisabled(event: Value) {
    return (
      isCrawler(navigator.userAgent) ||
      this.#disabled ||
      (isText(event) && this.#disabledEvents.includes(event))
    );
  }

  /** Send a page view with the title, address and campaign of the page. */
  track_pageview(properties?: Fields, options?: { event_name?: string }) {
    const page = {
      ...pageProperties(),
      ...campaign(),
      ...clickIds(),
      ...merge(isFields(properties) ? properties : {}),
    };
    if (this.#replays.isHeatmap()) {
      page.$captured_for_heatmap = true;
    }
    return this.track(options?.event_name || "$mp_web_page_view", page);
  }
  /** Start a timer. The next event with this name carries the elapsed time. */
  time_event(event?: string) {
    if (event === undefined) {
      this.#report("No event name provided to mixpanel.time_event");
    } else if (!this.#isDisabled(event)) {
      this.persistence.startTimer(event);
    }
  }
  track_links(...query: InteractionArguments) {
    return this.#observe(trackLinks, query);
  }
  track_forms(...query: InteractionArguments) {
    return this.#observe(trackForms, query);
  }
  #observe(
    observe: typeof trackLinks | typeof trackForms,
    query: InteractionArguments
  ) {
    if (this.config.img) {
      this.#report("You can't use DOM tracking functions with img = true.");
      return false;
    }
    const { signal } = this.#host;
    const start = () =>
      observe(
        {
          config: this.config,
          logger: this.#logger,
          signal,
          track: (event, properties, done) => {
            this.track(event, properties, done);
          },
        },
        query
      );
    let result: true | undefined | false = false;
    whenParsed(signal, () => {
      result = start();
    });
    return result;
  }
  /** Send an event with groups that are not registered. */
  track_with_groups(
    event: string,
    properties?: Fields,
    groups: Fields = {},
    done?: Callback
  ) {
    const known = Object.entries(groups).filter(([, id]) => isPresent(id));
    return this.track(
      event,
      merge(properties ?? {}, Object.fromEntries(known)),
      done
    );
  }
  /** Ignore some events, or all of them. */
  disable(events?: string[]) {
    if (events === undefined) {
      this.#disabled = true;
    } else {
      this.#disabledEvents.push(...events);
    }
  }
  enable(events?: string[]) {
    if (events === undefined) {
      this.#disabled = false;
    } else {
      this.#disabledEvents = this.#disabledEvents.filter(
        (event) => !events.includes(event)
      );
    }
  }

  // Properties of every event

  register(properties: Fields, options?: PersistOptions) {
    const args = this.#hooks.run(
      "before_register",
      properties,
      valueOf(options)
    );
    if (!args) {
      return;
    }
    const [changed, settings] = args;
    const { days, persistent } = readPersistOptions(settings);
    const accepted = isFields(changed) ? changed : {};
    if (persistent) {
      this.persistence.register(accepted, days);
    } else {
      this.#memory = merge(this.#memory, accepted);
    }
  }
  /** Set properties that have no value yet, or that still have the initial one. */
  register_once(properties: Fields, initial?: Value, options?: PersistOptions) {
    const args = this.#hooks.run(
      "before_register_once",
      properties,
      initial,
      valueOf(options)
    );
    if (!args) {
      return;
    }
    const [changed, first = "None", settings] = args;
    const { days, persistent } = readPersistOptions(settings);
    const accepted = isFields(changed) ? changed : {};
    if (persistent) {
      this.persistence.register_once(accepted, first, days);
      return;
    }
    for (const [key, value] of Object.entries(accepted)) {
      if (!Object.hasOwn(this.#memory, key) || this.#memory[key] === first) {
        this.#memory[key] = value;
      }
    }
  }
  unregister(name: string, options?: PersistOptions) {
    const args = this.#hooks.run("before_unregister", name, valueOf(options));
    if (!args) {
      return;
    }
    if (readPersistOptions(args[1]).persistent) {
      this.persistence.unregister(String(args[0]));
    } else {
      Reflect.deleteProperty(this.#memory, String(args[0]));
    }
  }
  name_tag(name: string) {
    this.register({ mp_name_tag: name });
  }
  get_property(name: string) {
    return this.persistence.get(name);
  }

  // Identity

  /** Connect this visitor to an ID of your own. */
  identify(id?: string, ...callbacks: IdentifyCallbacks) {
    if (!this.#consent.canStore) {
      this.#heldIdentity = id === undefined ? undefined : [id, callbacks];
      this.#logger.log("identify() held until consent");
      return;
    }
    const args = this.#hooks.run("before_identify", id);
    if (!args) {
      return -1;
    }
    const [next] = args;
    const previous = this.get_distinct_id();
    const changed = next !== previous;
    if (next && changed) {
      if (isText(next) && next.startsWith("$device:")) {
        this.#report("distinct_id cannot have $device: prefix");
        return -1;
      }
      this.register({ $user_id: next });
    }
    if (!this.get_property("$device_id")) {
      this.register_once(
        { $device_id: previous, $had_persisted_distinct_id: true },
        ""
      );
    }
    if (changed && next !== this.get_property("__alias")) {
      this.unregister("__alias");
      this.register({ distinct_id: next });
    }
    this.#isIdentified = true;
    this.people.flushQueue(callbacks);
    if (changed) {
      this.#track(
        "$identify",
        { $anon_distinct_id: previous, distinct_id: next },
        { skipHooks: true }
      );
      this.flags.reset();
    }
  }
  /** Connect another ID to this visitor. Returns -1 or -2 when nothing changes. */
  alias(alias: string, original?: string) {
    if (!this.#consent.canStore) {
      this.#logger.log("alias() dropped without consent");
      return;
    }
    if (alias === this.get_property("$people_distinct_id")) {
      this.#report(
        "Attempting to create alias for existing People user - aborting."
      );
      return -2;
    }
    const id = original ?? this.get_distinct_id();
    if (alias === id) {
      this.#report("alias matches current distinct_id - skipping api call.");
      this.identify(alias);
      return -1;
    }
    this.register({ __alias: alias });
    return this.#track(
      "$create_alias",
      { alias, distinct_id: id },
      { skipHooks: true },
      () => this.identify(alias)
    );
  }
  /** Forget the visitor and start with a new device ID. */
  reset() {
    this.#replays.stop();
    this.persistence.clear();
    this.#isIdentified = false;
    this.#heldIdentity = undefined;
    if (this.#consent.canStore) {
      this.#createDevice();
    }
    this.#record();
    this.flags.reset();
  }
  get_distinct_id() {
    return this.get_property("distinct_id");
  }
  get_tab_id() {
    return this.#tab;
  }

  // Groups

  get_group(key: string, id: GroupId) {
    const name = `${key}_${JSON.stringify(id)}`;
    const group =
      this.#groups.get(name) ?? new Group(this.#profileHost, key, id);
    this.#groups.set(name, group);
    return group;
  }
  set_group(key: string, ids: GroupId | GroupId[], done?: Callback) {
    if (!this.#consent.canTrack) {
      done?.(0);
      return;
    }
    const list = Array.isArray(ids) ? ids : [ids];
    this.register({ [key]: list });
    return this.people.set(key, list, done);
  }
  add_group(key: string, id: GroupId, done?: Callback) {
    if (!this.#consent.canTrack) {
      done?.(0);
      return;
    }
    const current = this.get_property(key);
    if (current === undefined) {
      this.register({ [key]: [id] });
    } else if (Array.isArray(current) && !current.includes(id)) {
      this.register({ [key]: [...current, id] });
    }
    return this.people.union(key, id, done);
  }
  remove_group(key: string, id: GroupId, done?: Callback) {
    if (!this.#consent.canTrack) {
      done?.(0);
      return;
    }
    const current = this.get_property(key);
    if (Array.isArray(current)) {
      const position = current.indexOf(id);
      if (position !== -1) {
        current.splice(position, 1);
        // The pinned release stores the rest of the list under this name.
        this.register({ tk: current });
      }
      if (current.length === 0) {
        this.unregister(key);
      }
    }
    return this.people.remove(key, id, done);
  }

  // Consent

  /** Allow tracking. This sends an `$opt_in` event. */
  opt_in_tracking(options?: ConsentOptions) {
    this.#consent.optIn(options);
  }
  opt_out_tracking(options?: ConsentOptions) {
    this.#consent.optOut(options);
  }
  object_to_tracking(options?: ConsentOptions) {
    this.#consent.object(options);
  }
  has_opted_in_tracking(options?: ConsentOptions) {
    return this.#consent.hasOptedIn(options);
  }
  has_opted_out_tracking(options?: ConsentOptions) {
    return this.#consent.hasOptedOut(options);
  }
  clear_opt_in_out_tracking(options?: ConsentOptions) {
    this.#consent.clear(options);
  }
  _consent_allows(permission: Permission) {
    return this.#consent.allows(permission);
  }

  // Session replay

  async start_session_recording() {
    await this.#record(true);
  }
  async stop_session_recording() {
    await this.#replays.stop();
  }
  async pause_session_recording() {
    await this.#replays.pause();
  }
  async resume_session_recording() {
    await this.#replays.resume();
  }
  get_session_recording_properties() {
    return this.#replays.properties();
  }
  get_session_replay_url() {
    return this.#replays.address();
  }
  __get_recorder() {
    return this.#replays.recorder;
  }
  __get_recording_init_promise() {
    return this.#recordingCheck;
  }

  // Delivery and options

  start_batch_senders() {
    this.#delivery.start();
  }
  stop_batch_senders() {
    this.#delivery.stop();
  }
  add_hook(name: HookName, hook: Hook) {
    this.#hooks.add(name, hook);
  }
  remove_hook(name: HookName, hook: Hook) {
    this.#hooks.remove(name, hook);
  }
  set_config(options: MixpanelOptions) {
    const { consent_mode: mode, ...changes } = options;
    if ("consent_mode" in options && mode !== this.config.consent_mode) {
      this.#logger.critical(
        "consent_mode can only be set at init; ignoring the change"
      );
    }
    const defined = Object.entries(changes).filter(
      ([, value]) => value !== undefined
    );
    Object.assign(this.config, Object.fromEntries(defined));
    this.#applyConfig(changes);
  }
  #applyConfig(changes: MixpanelOptions) {
    const { config } = this;
    config.persistence_name ||= config.cookie_name;
    config.disable_persistence ||= config.disable_cookie;
    if (changes.hooks) {
      this.#hooks.replace(changes.hooks);
    }
    if (!this.#isOpen) {
      return;
    }
    if (changes.batch_size) {
      this.#delivery.resetSizes();
    }
    this.persistence.update_config(config);
    if ("autocapture" in changes || "record_heatmap_data" in changes) {
      this.#capture();
    }
  }
  get_config(): MixpanelConfig<Mixpanel>;
  get_config<Name extends keyof MixpanelConfig<Mixpanel>>(
    name: Name
  ): MixpanelConfig<Mixpanel>[Name];
  get_config(name?: keyof MixpanelConfig<Mixpanel>) {
    return name === undefined ? this.config : this.config[name];
  }
  get_api_host(channel: Channel) {
    return this.config.api_hosts[channel] || this.config.api_host;
  }
  #endpoint(channel: Channel, route: Route) {
    return `${this.get_api_host(channel)}/${this.config.api_routes[route]}`;
  }
  toString() {
    const { name } = this.config;
    return name === "mixpanel" ? name : `mixpanel.${name}`;
  }
  #report(error: Error | string, cause?: Error) {
    this.#logger.error(String(error));
    const failure = error instanceof Error || cause ? error : new Error(error);
    try {
      this.config.error_reporter(failure, cause);
    } catch (error_) {
      this.#logger.error("error_reporter failed", String(error_));
    }
  }
}
