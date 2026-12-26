import { cookielessId, forgetProof } from "./config.js";
import type { Engine } from "./engine.js";
import { createId } from "./identifiers.js";
import type { BootstrapOptions } from "./options.js";
import { stored } from "./property-names.js";
import { isBlank, isEmpty, isText, stringify } from "./values.js";
import type { Properties } from "./values.js";

const reserved = new Set(["distinct_id", "distinctid", "undefined", "null"]);

const describePerson = (id: string, set?: Properties, once?: Properties) =>
  stringify({
    distinct_id: id,
    userPropertiesToSet: set,
    userPropertiesToSetOnce: once,
  });

export interface ResetOptions {
  resetDeviceID?: boolean;
  bootstrap?: BootstrapOptions;
}

/** Decide which visitor, person and groups events belong to. */
export class Identity {
  readonly #engine: Engine;
  readonly #startup: BootstrapOptions;
  /** The last person update, so that a repeated one is not sent. */
  #sent: string | undefined;

  constructor(engine: Engine) {
    this.#engine = engine;
    this.#startup = engine.config.bootstrap;
    engine.onIdentityReplaced = () => {
      this.#sent = undefined;
    };
  }

  /** Apply the identity that the page was started with. */
  start() {
    const engine = this.#engine;
    const { distinctID: id, isIdentifiedID: identified } =
      engine.config.bootstrap;
    if (id) {
      this.#startWith(id, identified === true);
    }
    engine.ensureId();
  }
  #startWith(id: string, identified: boolean) {
    const { persistence } = this.#engine;
    const known = this.#engine.hasValidId ? this.#engine.distinctId : undefined;
    const state = persistence.get(stored.userState);
    if (identified && known !== undefined && known !== id) {
      if (state === "anonymous") {
        this.identify(id);
        return;
      }
      if (state === "identified") {
        this.#engine.log.warn(
          "bootstrap.distinctID differs from the stored visitor, who was kept. Call reset() first to change visitors."
        );
        return;
      }
    }
    const device = this.#engine.config.get_device_id(createId());
    const kept = known === undefined ? this.#engine.deviceId : undefined;
    persistence.set(stored.userState, identified ? "identified" : "anonymous");
    persistence.register({
      [stored.deviceId]: identified ? (kept ?? device) : id,
      [stored.distinctId]: id,
    });
  }

  #accepts(id: string) {
    if (!id || isBlank(id)) {
      this.#engine.log.problem("identify() needs a unique user ID.");
      return false;
    }
    if (id === cookielessId || reserved.has(id.toLowerCase())) {
      this.#engine.log.problem(
        `identify() was called with "${id}", which cannot identify one person.`
      );
      return false;
    }
    return true;
  }

  identify(given: string | number, set?: Properties, once?: Properties) {
    const id = String(given ?? "");
    const engine = this.#engine;
    if (!this.#accepts(id) || !engine.requirePerson("identify()")) {
      return;
    }
    engine.reconcile();
    const before = engine.distinctId;
    const moved =
      engine.persistence.syncCookie() && engine.distinctId !== before;
    const replaced = engine.adoptReplacedIdentity(false);
    const { persistence } = engine;
    const previous = engine.distinctId;
    persistence.register({ $user_id: id });
    if (!persistence.get(stored.deviceId)) {
      persistence.registerOnce(
        { $device_id: previous, $had_persisted_distinct_id: true },
        ""
      );
    }
    if (id !== previous && id !== persistence.get(stored.alias)) {
      persistence.unregister(stored.alias);
      persistence.register({ [stored.distinctId]: id });
    }
    const anonymous =
      (persistence.get(stored.userState) || "anonymous") === "anonymous";
    const changed = id !== previous;
    if (changed && anonymous) {
      this.#join(id, previous, set, once);
    } else if (anonymous) {
      this.#confirm(id, set, once);
    } else if (set || once) {
      this.setPersonProperties(set, once);
    }
    if (changed || moved || replaced) {
      engine.flags.reloadFeatureFlags();
      engine.flags.resetFlagCallReported();
    } else if (anonymous && (set || once)) {
      engine.flags.reloadFeatureFlags();
    }
  }
  /** Connect what the visitor did anonymously to their account. */
  #join(id: string, previous: string, set?: Properties, once?: Properties) {
    const { config, flags, persistence } = this.#engine;
    persistence.set(stored.userState, "identified");
    const properties: Properties = { distinct_id: id };
    if (!config.reuseAnonymousId) {
      properties.$anon_distinct_id = previous;
    }
    this.#update("$identify", properties, id, set, once);
    flags.setAnonymousDistinctId(
      config.reuseAnonymousId ? undefined : previous
    );
  }
  #confirm(id: string, set?: Properties, once?: Properties) {
    this.#engine.persistence.set(stored.userState, "identified");
    this.#update("$set", undefined, id, set, once);
  }
  #update(
    event: string,
    properties: Properties | undefined,
    id: string,
    set: Properties = {},
    once: Properties = {}
  ) {
    const engine = this.#engine;
    engine.flags.setPersonPropertiesForFlags(
      { $set: set, $set_once: once },
      false
    );
    if (engine.config.cookieWinsOnConflict) {
      engine.persistence.flush();
    }
    const sent = properties
      ? engine.capture(event, properties, { $set: set, $set_once: once })
      : engine.capture(event, { $set: set, $set_once: once });
    if (sent) {
      this.#sent = describePerson(id, set, once);
    }
  }

  setPersonProperties(set?: Properties, once?: Properties) {
    const engine = this.#engine;
    if ((!set && !once) || !engine.requirePerson("setPersonProperties()")) {
      return;
    }
    const description = describePerson(engine.distinctId, set, once);
    if (description === this.#sent) {
      engine.log.info("A repeated person update was ignored.");
      return;
    }
    const properties = { $set: set ?? {}, $set_once: once ?? {} };
    engine.flags.setPersonPropertiesForFlags(properties);
    if (engine.capture("$set", properties)) {
      this.#sent = description;
    }
  }
  unsetPersonProperties(given: string | readonly string[]) {
    const engine = this.#engine;
    const names = [given].flat().filter((name) => isText(name) && name);
    if (
      names.length === 0 ||
      !engine.requirePerson("unsetPersonProperties()")
    ) {
      return;
    }
    engine.flags.unsetPersonPropertiesForFlags(names);
    engine.capture("$set", { $unset: names });
    this.#sent = undefined;
  }

  group(type: string, key: string, properties?: Properties) {
    const engine = this.#engine;
    if (!type || !key) {
      engine.log.error("group() needs a group type and a group key.");
      return;
    }
    engine.persistence.syncCookie();
    engine.adoptReplacedIdentity();
    const known = engine.groups;
    const changed = known[type] !== key;
    if (changed) {
      engine.flags.resetGroupPropertiesForFlags(type);
    }
    engine.persistence.register({ $groups: { ...known, [type]: key } });
    if ((changed || properties) && engine.processesPerson) {
      const event: Properties = { $group_key: key, $group_type: type };
      if (properties) {
        event.$group_set = properties;
      }
      engine.capture("$groupidentify", event);
    }
    if (properties && engine.requirePerson("setGroupPropertiesForFlags()")) {
      engine.flags.setGroupPropertiesForFlags({ [type]: properties });
    } else if (changed && !properties) {
      engine.flags.reloadFeatureFlags();
    }
  }
  resetGroups() {
    const { flags, persistence } = this.#engine;
    persistence.register({ $groups: {} });
    flags.resetGroupPropertiesForFlags();
    flags.reloadFeatureFlags();
  }

  alias(id: string, original?: string) {
    const engine = this.#engine;
    if (id === engine.persistence.get("$people_distinct_id")) {
      engine.log.problem("alias() cannot use the ID of an existing person.");
      return -2;
    }
    if (!engine.requirePerson("alias()")) {
      return;
    }
    const source = original ?? engine.distinctId;
    if (id === source) {
      this.identify(id);
      return -1;
    }
    engine.persistence.register({ [stored.alias]: id });
    return engine.capture("$create_alias", { alias: id, distinct_id: source });
  }

  /**
   * Forget the visitor and start again as a new anonymous one. A consent change
   * keeps the stored choice and does not count as a request for a new device.
   */
  reset(
    { bootstrap, resetDeviceID: newDevice = false }: ResetOptions = {},
    changesConsent = false
  ) {
    const engine = this.#engine;
    const { config, flags, persistence } = engine;
    for (const feature of engine.features) {
      feature.beforeReset?.();
    }
    engine.release();
    engine.retries.forgetStored();
    config.bootstrap = bootstrap ?? this.#startup;
    const device = persistence.get(stored.deviceId);
    const model = persistence.get(stored.deviceModel);
    const recording = persistence.get(stored.replayConfig);
    if (!changesConsent) {
      const { capturing } = engine;
      engine.consent.reset();
      if (capturing && !engine.capturing) {
        engine.log.problem(
          "reset() cleared the stored choice, so capturing is off again. Call reset() before opting in."
        );
      }
    }
    const clear = () => {
      persistence.clear();
      engine.sessionStore.clear();
      engine.clearSessionNames();
      if (recording !== undefined) {
        persistence.register({ [stored.replayConfig]: recording });
      }
      flags.onReset();
      for (const feature of engine.features) {
        feature.onReset?.();
      }
      persistence.set(stored.userState, "anonymous");
      engine.session?.reset();
      this.#sent = undefined;
      this.#renew(newDevice, device);
      if (!newDevice && model !== undefined) {
        persistence.register({ [stored.deviceModel]: model });
      }
      persistence.register(
        { $last_posthog_reset: new Date().toISOString() },
        1
      );
      if (bootstrap) {
        this.#restart(bootstrap);
      }
    };
    if (changesConsent) {
      engine.replaceVisitor(clear);
    } else {
      clear();
      engine.applyConsent();
    }
    forgetProof(config);
    for (const feature of engine.features) {
      feature.afterReset?.();
    }
    flags.reloadFeatureFlags();
  }
  #renew(newDevice: boolean, device: Properties[string]) {
    const { config, persistence } = this.#engine;
    if (config.cookieless_mode === "always") {
      persistence.registerOnce(
        { $device_id: null, distinct_id: cookielessId },
        ""
      );
      return;
    }
    const id = config.get_device_id(createId());
    persistence.registerOnce(
      { $device_id: newDevice ? id : device, distinct_id: id },
      ""
    );
  }
  #restart(bootstrap: BootstrapOptions) {
    const engine = this.#engine;
    const { distinctID: id, isIdentifiedID, sessionID } = bootstrap;
    if (id && !engine.consent.cookieless) {
      engine.persistence.set(
        stored.userState,
        isIdentifiedID ? "identified" : "anonymous"
      );
      engine.persistence.register({ [stored.distinctId]: id });
    }
    engine.flags.initialize();
    if (sessionID && !engine.session?.bootstrap(sessionID, true)) {
      const { sessionID: _, ...rest } = bootstrap;
      engine.config.bootstrap = rest;
    }
  }

  /** Create a profile for a visitor who has none, without setting anything. */
  createPersonProfile() {
    if (
      !this.#engine.processesPerson &&
      this.#engine.requirePerson("createPersonProfile()")
    ) {
      this.setPersonProperties({}, {});
    }
  }
  setInternalOrTestUser() {
    if (this.#engine.requirePerson("setInternalOrTestUser()")) {
      this.setPersonProperties({ $internal_or_test_user: true });
    }
  }
  get hasGroups() {
    return !isEmpty(this.#engine.groups);
  }
}
