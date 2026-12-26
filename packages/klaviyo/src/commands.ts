import { isCallable } from "@ownside/core/callable";
import type { Value } from "@ownside/core/values";
import {
  fieldsOf,
  isFields,
  isText,
  listOf,
  textOf,
} from "@ownside/core/values";

import { cacheEvent } from "./events.js";
import type { TokenProvider } from "./personal/personalizer.js";
import type { Tracker } from "./tracker.js";

/** Callbacks of the page. Klaviyo calls them with the result of the method. */
export type Callback = (value?: Value) => void;
export type Argument = Callback | TokenProvider | Value;
type Method = (...args: Argument[]) => Value;
export type LegacyName =
  | "account"
  | "clearIdentity"
  | "cookieDomain"
  | "enableAnonymousTracking"
  | "identify"
  | "isIdentified"
  | "track"
  | "trackActivity"
  | "trackOnce"
  | "trackViewedItem";
type PageName =
  | "account"
  | "cacheEvent"
  | "cookieDomain"
  | "getGroupMembership"
  | "identify"
  | "isIdentified"
  | "openForm"
  | "sendCachedEvents"
  | "setJWTProvider"
  | "setMarketContext"
  | "track"
  | "trackViewedItem";
export type LegacyMethods = Record<LegacyName, Method>;
export type PageMethods = Record<PageName, Method>;
export type Methods = Readonly<Record<string, Method>>;

const dataOf = (value: Argument) => (isCallable(value) ? undefined : value);
const callbackOf = (value: Argument): Callback | undefined =>
  // SAFETY: The place of the argument decides which kind of function the page gave.
  isCallable(value) ? (value as Callback) : undefined;
const providerOf = (value: Argument): TokenProvider | undefined =>
  // SAFETY: The place of the argument decides which kind of function the page gave.
  isCallable(value) ? (value as TokenProvider) : undefined;
const recordOf = (value: Argument) => fieldsOf(dataOf(value));
const textIn = (value: Argument) => textOf(dataOf(value));
const listIn = (value: Argument) => listOf(dataOf(value)).filter(isText);

const reply = (value: Value, done: Argument) => {
  callbackOf(done)?.(value);
  return value;
};

/** The methods of _learnq, Klaviyo's first page API. Its arguments have fixed places. */
export const legacyMethods = (tracker: Tracker): LegacyMethods => {
  const track: Method = (name, properties, done, service, relationships) =>
    tracker.track(textIn(name) ?? "", recordOf(properties), {
      callback: callbackOf(done),
      relationships: isFields(dataOf(relationships))
        ? recordOf(relationships)
        : undefined,
      service: textIn(service),
    });
  return {
    account: (id, done) => {
      const account = textIn(id);
      return reply(
        account ? tracker.setAccount(account) : tracker.company || null,
        done
      );
    },
    clearIdentity: () => {
      tracker.reset();
    },
    cookieDomain: (domain, done) => {
      const name = textIn(domain);
      if (name && tracker.company) {
        tracker.identity.domain = name;
      }
      return reply(tracker.identity.domain ?? null, done);
    },
    enableAnonymousTracking: () => {
      if (!tracker.identity.fields?.$anonymous) {
        tracker.identify({ $anonymous: crypto.randomUUID() });
      }
    },
    identify: (fields, overwrite, store, done, relationships, keys) => {
      const given = dataOf(fields);
      return tracker.identify(isFields(given) ? given : undefined, {
        callback: callbackOf(done),
        keys: listIn(keys),
        overwrite: overwrite !== false,
        relationships: isFields(dataOf(relationships))
          ? recordOf(relationships)
          : undefined,
        store: store !== false,
      });
    },
    isIdentified: (done) => reply(tracker.identity.known, done),
    track,
    trackActivity: () => {
      tracker.trackActivity();
    },
    trackOnce: (name, properties, done) =>
      track(name, { __track_once__: true, ...recordOf(properties) }, done),
    trackViewedItem: (item, done) => {
      if (isFields(dataOf(item))) {
        tracker.trackViewedItem(recordOf(item), callbackOf(done));
      }
    },
  };
};

/** What the page object can do beyond tracking. */
export interface PageFeatures {
  openForm: (formId: string) => void;
  setMarket: (context: Value) => void;
  setTokenProvider: (provider: TokenProvider) => void;
}

/** The methods of the klaviyo object. A callback comes last, wherever that is. */
export const pageMethods = (
  tracker: Tracker,
  { openForm, setMarket, setTokenProvider }: PageFeatures,
  legacy: (name: LegacyName, ...args: Argument[]) => Value
): PageMethods => {
  const findGroups = async (names: readonly string[], done?: Callback) => {
    done?.(await tracker.groups(names));
  };
  return {
    account: (...args) =>
      legacy("account", textIn(args[0]), callbackOf(args.at(-1))),
    cacheEvent: (event, done) => {
      const { event: name, properties } = recordOf(event);
      if (tracker.active) {
        cacheEvent(textOf(name) ?? "", fieldsOf(properties));
      }
      return reply(undefined, done);
    },
    cookieDomain: (...args) =>
      legacy("cookieDomain", textIn(args[0]), callbackOf(args.at(-1))),
    getGroupMembership: (names, done) => {
      void findGroups(listIn(names), callbackOf(done));
    },
    identify: (...args) =>
      legacy(
        "identify",
        dataOf(args[0]),
        undefined,
        undefined,
        tracker.expect(callbackOf(args.at(-1)))
      ),
    isIdentified: (done) => legacy("isIdentified", done),
    openForm: (formId, done) => {
      const id = textIn(formId);
      if (id) {
        openForm(id);
      }
      return reply(undefined, done);
    },
    sendCachedEvents: (_company, identity, _extra, done) => {
      tracker.sendCached(recordOf(identity));
      return reply(undefined, done);
    },
    setJWTProvider: (provider, done) => {
      const source = providerOf(provider);
      if (source) {
        setTokenProvider(source);
      }
      return reply(source !== undefined, done);
    },
    setMarketContext: (context, done) => {
      setMarket(dataOf(context));
      callbackOf(done)?.();
    },
    track: (...args) =>
      legacy(
        "track",
        args[0],
        recordOf(args[1]),
        tracker.expect(callbackOf(args.at(-1)), false)
      ),
    trackViewedItem: (item, done) =>
      legacy("trackViewedItem", item, tracker.expect(callbackOf(done))),
  };
};
