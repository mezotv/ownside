import { isCallable } from "@ownside/core/callable";
import { isFields } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Consent } from "./consent.js";
import type { Logger } from "./logger.js";
import type { Callback } from "./options.js";
import type { Persistence } from "./persistence.js";

export type ChangeOrCallback = Value | Callback;
interface ProfileConfig {
  save_referrer: boolean;
  token: string;
  verbose: boolean;
}
export interface ProfileHost {
  readonly config: ProfileConfig;
  readonly consent: Consent;
  readonly logger: Logger;
  readonly persistence: Persistence;
  isIdentified: () => boolean;
  sendGroup: (update: Fields, done?: Callback) => Fields | false;
  sendPerson: (update: Fields, done?: Callback) => Fields | false;
  toString: () => string;
}

/** Both methods accept a record and callback, or a name, value and callback. */
const readChange = (
  change: string | Fields,
  value: ChangeOrCallback,
  last: Callback | undefined,
  reserved: readonly string[]
) => {
  const isRecord = isFields(change);
  const single = isCallable(value) ? undefined : value;
  const changes = isRecord ? change : { [change]: single };
  const done = isRecord && isCallable(value) ? value : last;
  const kept = Object.entries(changes).filter(
    ([key]) => !isRecord || !reserved.includes(key)
  );
  return { changes: Object.fromEntries(kept), done };
};
const asLists = (changes: Fields): Fields =>
  Object.fromEntries(
    Object.entries(changes).map(([key, value]) => [
      key,
      Array.isArray(value) ? value : [value],
    ])
  );

/** The updates that people and groups share. */
export abstract class Profile {
  protected readonly host: ProfileHost;
  protected abstract readonly reserved: readonly string[];

  constructor(host: ProfileHost) {
    this.host = host;
  }
  protected abstract send(
    update: Fields,
    done?: Callback
  ): Fields | false | undefined;

  protected change(
    operation: string,
    [change, value, last]: [
      string | Fields,
      ChangeOrCallback,
      Callback | undefined,
    ],
    adjust: (changes: Fields) => Fields = (changes) => changes
  ) {
    const { changes, done } = readChange(change, value, last, this.reserved);
    if (this.host.consent.canTrack) {
      return this.send({ [operation]: adjust(changes) }, done);
    }
    done?.(0);
  }

  /** Replace properties. */
  set(change: string | Fields, value?: ChangeOrCallback, done?: Callback) {
    return this.change("$set", [change, value, done]);
  }
  /** Set properties that have no value yet. */
  set_once(change: string | Fields, value?: ChangeOrCallback, done?: Callback) {
    return this.change("$set_once", [change, value, done]);
  }
  /** Add list items that are missing. */
  union(change: string | Fields, value?: ChangeOrCallback, done?: Callback) {
    return this.change("$union", [change, value, done], asLists);
  }
  /** Remove a value from lists. */
  remove(change: string | Fields, value?: ChangeOrCallback, done?: Callback) {
    return this.change("$remove", [change, value, done]);
  }
  /** Delete properties. */
  unset(names: string | string[], done?: Callback) {
    if (this.host.consent.canTrack) {
      const list = Array.isArray(names) ? names : [names];
      return this.send(
        { $unset: list.filter((name) => !this.reserved.includes(name)) },
        done
      );
    }
    done?.(0);
  }
}
