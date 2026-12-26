import { isFields } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { encodeDates, isEmpty, leadingNumber, truncate } from "./encoding.js";
import { profileProperties } from "./environment.js";
import type { Callback } from "./options.js";
import { operationOf } from "./profile-queue.js";
import { Profile } from "./profile.js";
import type { ChangeOrCallback } from "./profile.js";

/** The profile of the current visitor. Updates wait until `identify` runs. */
export class People extends Profile {
  protected readonly reserved = [
    "$distinct_id",
    "$token",
    "$device_id",
    "$user_id",
    "$had_persisted_distinct_id",
  ];

  protected send(update: Fields, done?: Callback) {
    const { config, logger, persistence } = this.host;
    const person: Fields = {
      ...update,
      $distinct_id: persistence.get("distinct_id"),
      $token: config.token,
    };
    for (const name of [
      "$device_id",
      "$user_id",
      "$had_persisted_distinct_id",
    ]) {
      const value = persistence.get(name);
      if (value) {
        person[name] = value;
      }
    }
    const encoded = encodeDates(person);
    if (this.host.isIdentified()) {
      return this.host.sendPerson(encoded, done);
    }
    const operation = operationOf(encoded);
    if (operation) {
      persistence.queue(operation, encoded);
    } else {
      logger.error("Invalid profile update", encoded);
    }
    done?.(config.verbose ? { error: null, status: -1 } : -1);
    return truncate(encoded, 255);
  }

  override set(
    change: string | Fields,
    value?: ChangeOrCallback,
    done?: Callback
  ) {
    const { config, consent, persistence } = this.host;
    if (consent.canTrack && config.save_referrer) {
      persistence.update_referrer_info(document.referrer);
    }
    return this.change("$set", [change, value, done], (changes) => ({
      ...profileProperties(),
      ...changes,
    }));
  }

  /** Add to numbers. The default step is 1. */
  increment(
    change: string | Fields,
    value?: ChangeOrCallback,
    done?: Callback
  ) {
    const step = isFields(change) ? value : (value ?? 1);
    return this.change("$add", [change, step, done], (changes) =>
      isFields(change) ? this.#numbers(changes) : changes
    );
  }
  #numbers(changes: Fields) {
    return Object.fromEntries(
      Object.entries(changes).filter(([, value]) => {
        const valid = !Number.isNaN(leadingNumber(String(value)));
        if (!valid) {
          this.host.logger.error("people.increment expects a number");
        }
        return valid;
      })
    );
  }

  /** Add an item to lists. */
  append(change: string | Fields, value?: ChangeOrCallback, done?: Callback) {
    return this.change("$append", [change, value, done]);
  }

  /** Mixpanel retired revenue profiles. The method does nothing. */
  track_charge(
    _amount?: Value,
    _properties?: ChangeOrCallback,
    done?: Callback
  ) {
    if (this.host.consent.canTrack) {
      this.host.logger.error("people.track_charge no longer has any effect");
    } else {
      done?.(0);
    }
  }
  clear_charges(done?: Callback) {
    return this.set("$transactions", [], done);
  }
  /** Delete the profile. The visitor must be identified. */
  delete_user() {
    if (this.host.isIdentified()) {
      return this.send({ $delete: this.host.persistence.get("distinct_id") });
    }
    this.host.logger.error("people.delete_user requires identify first");
  }

  /** Send everything that waited for an identity. */
  flushQueue(callbacks: (Callback | undefined)[] = []) {
    const [set, add, append, once, union, unset, remove] = callbacks;
    const { persistence } = this.host;
    const records = [
      [
        "$set",
        set,
        (changes: Fields, done: Callback) => this.set(changes, done),
      ],
      [
        "$set_once",
        once,
        (changes: Fields, done: Callback) => this.set_once(changes, done),
      ],
      [
        "$unset",
        unset,
        (changes: Fields, done: Callback) =>
          this.unset(Object.keys(changes), done),
      ],
      [
        "$add",
        add,
        (changes: Fields, done: Callback) => this.increment(changes, done),
      ],
      [
        "$union",
        union,
        (changes: Fields, done: Callback) => this.union(changes, done),
      ],
    ] as const;
    for (const [operation, after, deliver] of records) {
      const queued = persistence.queued(operation);
      if (isFields(queued) && !isEmpty(queued)) {
        const changes = { ...queued };
        persistence.unqueue(operation, changes);
        deliver(changes, (result, data) => {
          if (result === 0) {
            persistence.queue(operation, { [operation]: changes });
          }
          after?.(result, data);
        });
      }
    }
    this.#flushList("$append", append);
    this.#flushList("$remove", remove);
  }

  #flushList(operation: "$append" | "$remove", after?: Callback) {
    const { persistence } = this.host;
    const waiting = persistence.queued(operation);
    let count = Array.isArray(waiting) ? waiting.length : 0;
    while (count > 0) {
      count -= 1;
      const list = persistence.queued(operation);
      const item = Array.isArray(list) ? list.pop() : undefined;
      persistence.save();
      if (isFields(item) && !isEmpty(item)) {
        const done: Callback = (result, data) => {
          if (result === 0) {
            persistence.queue(operation, { [operation]: item });
          }
          after?.(result, data);
        };
        if (operation === "$append") {
          this.append(item, done);
        } else {
          this.remove(item, done);
        }
      }
    }
  }

  override toString() {
    return `${this.host.toString()}.people`;
  }
}
