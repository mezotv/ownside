import { fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Engine } from "./engine.js";
import { cookieLifetime } from "./limits.js";
import type { Store } from "./stores.js";

const lifetime = { expires: cookieLifetime };
const added = "eventPropertiesTelemetry - added new properties";
const removed = "eventPropertiesTelemetry - removed properties";
/** Properties that Heap adds to every event of this browser. */
export class EventProperties {
  readonly #engine: Engine;
  readonly #place: Store | undefined;
  constructor(engine: Engine, place?: Store) {
    this.#engine = engine;
    this.#place = place;
  }
  get #store() {
    const { cookies, local, settings } = this.#engine;
    const chosen =
      settings.eventPropertiesStorage === "localstorage" ? local : cookies;
    return this.#place ?? chosen;
  }
  get #key() {
    return `_hp5_event_props.${this.#engine.envId}`;
  }
  get all(): Fields {
    return fieldsOf(this.#store.get(this.#key));
  }
  add(properties: Fields) {
    if (this.#engine.isStopped) {
      return;
    }
    this.#store.set(this.#key, { ...this.all, ...properties }, lifetime);
    const count = Object.keys(properties).length;
    if (count > 0) {
      this.#engine.telemetry.record(added, count);
    }
    this.#engine.classic.updateEventProperties(this.all);
  }
  removeOne(name: string) {
    const { [name]: value, ...rest } = this.all;
    if (value) {
      this.#store.set(this.#key, rest, lifetime);
      this.#engine.telemetry.record(removed, 1);
      this.#engine.classic.updateEventProperties(rest);
    }
  }
  clear() {
    const count = Object.keys(this.all).length;
    if (count > 0) {
      this.#engine.telemetry.record(removed, count);
    }
    this.remove();
    this.#engine.classic.updateEventProperties({});
  }
  remove() {
    this.#store.remove(this.#key);
  }
}
