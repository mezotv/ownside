import type { Value } from "@ownside/core/values";
import { isFlag, isPresent, isText } from "@ownside/core/values";

import type { Config } from "./config.js";
import type { ConsentTiers } from "./consent-tiers.js";
import { inOrder } from "./field-order.js";
import { randomText } from "./random.js";
import type { Store } from "./store.js";
import { defaultLifetime } from "./store.js";
import type { IdentityChange } from "./topics.js";

export const anonymousPrefix = "_PENDO_T_";
const anonymousLength = 11;
export const placeholderVisitor = "VISITOR-UNIQUE-ID";
export const cookielessVisitor = "__cookieless_visitor__";
export const accountSeparator = "::";

export const isAnonymousId = (value: Value) =>
  isText(value) && value.startsWith(anonymousPrefix);
/** Accept what can name a visitor or an account: a text with content, or a number. */
export const isIdentifier = (value: Value) =>
  isPresent(value) &&
  value !== accountSeparator &&
  !isFlag(value) &&
  Object(value) !== value &&
  String(value).trim() !== "";
export const createAnonymousId = () =>
  `${anonymousPrefix}${randomText(anonymousLength)}`;

interface IdentityOptions {
  apiKey: string;
  config: Config;
  consent: ConsentTiers;
  onChange: (change: IdentityChange) => void;
  store: Store;
}
export const createIdentity = ({
  apiKey,
  config,
  consent,
  onChange,
  store,
}: IdentityOptions) => {
  let visitorId: string | undefined;
  let accountId: string | null | undefined;
  let oldVisitorId: string | null | undefined;
  const report = (change: IdentityChange) =>
    onChange({
      ...inOrder(
        "old_visitor_id old_account_id wasCleared visitor_id account_id",
        { ...change }
      ),
    });
  const persists = () => !config.flag("disablePersistence");
  const suffix = () => config.text("identityStorageSuffix");
  const read = (name: string) => {
    const shared = suffix();
    const found =
      store.read(name, { suffix: shared }) ??
      (shared ? store.read(name) : undefined);
    if (shared) {
      store.clear(name);
    }
    return found;
  };
  const write = (name: string, text: string | number) =>
    store.write(name, text, {
      lifetime: config.number("identityStorageLifetime", defaultLifetime),
      suffix: suffix(),
    });
  const forget = (...names: string[]) => {
    for (const name of names) {
      store.clear(name, { suffix: suffix() ?? apiKey });
    }
  };
  const setVisitor = (value: string) => {
    const next = consent.allowsIdentity() ? value : cookielessVisitor;
    if (visitorId === next) {
      return;
    }
    if (persists()) {
      write("visitorId", next);
    }
    visitorId = next;
  };
  const known = () => {
    if (isIdentifier(visitorId)) {
      return visitorId;
    }
    if (persists()) {
      const stored = read("visitorId");
      if (
        isIdentifier(stored) &&
        (!config.flag("forceAnonymous") || isAnonymousId(stored))
      ) {
        return stored;
      }
    }
  };
  const visitor = () => {
    const found = known();
    if (found) {
      setVisitor(found);
    }
    return found;
  };
  const ensureVisitor = () => {
    setVisitor(known() ?? createAnonymousId());
    return visitorId ?? cookielessVisitor;
  };
  const account = () => {
    if (
      !isIdentifier(accountId) &&
      persists() &&
      !config.flag("forceAnonymous")
    ) {
      accountId = read("accountId") ?? null;
    }
    return accountId;
  };
  const clearAccount = () => {
    accountId = undefined;
    config.setPageField("account", undefined);
    if (persists()) {
      forget("accountId");
    }
  };
  const setAccount = (value: Value) => {
    if (value === undefined || !consent.allowsIdentity()) {
      return;
    }
    if (isIdentifier(value)) {
      accountId = String(value);
      if (persists()) {
        write("accountId", accountId);
      }
    } else {
      clearAccount();
    }
  };
  return {
    account,
    /** Forget the visitor. With `track` false the next one has no identity either. */
    clear(track: boolean) {
      const change = {
        old_account_id: account(),
        old_visitor_id: visitor(),
        wasCleared: true,
      };
      forget("visitorId", "accountId", "oldVisitorId");
      visitorId = undefined;
      accountId = undefined;
      if (track) {
        ensureVisitor();
      } else {
        setVisitor(cookielessVisitor);
      }
      report({ ...change, account_id: account(), visitor_id: visitor() });
    },
    clearAccount,
    ensureVisitor,
    forget,
    identify(id: Value, accountValue?: Value) {
      if (!isIdentifier(id)) {
        return;
      }
      const change = {
        old_account_id: account(),
        old_visitor_id: visitor(),
      };
      setVisitor(String(id));
      setAccount(accountValue);
      const next = { account_id: account(), visitor_id: ensureVisitor() };
      const joined = change.old_visitor_id !== next.visitor_id;
      if (!joined && change.old_account_id === next.account_id) {
        return;
      }
      if (joined && change.old_visitor_id) {
        oldVisitorId = change.old_visitor_id;
        write("oldVisitorId", oldVisitorId);
      }
      report({ ...change, ...next });
    },
    oldVisitor() {
      if (oldVisitorId === undefined && persists()) {
        oldVisitorId = read("oldVisitorId") ?? null;
      }
      return oldVisitorId;
    },
    persists,
    read,
    visitor,
    /** The current visitor, or an anonymous one that is not kept. */
    visitorOrAnonymous: () => visitor() ?? createAnonymousId(),
    write,
  };
};
export type Identity = ReturnType<typeof createIdentity>;

/** Tell the server to join an anonymous visitor to a known one. */
export const joinsVisitor = (change: IdentityChange) =>
  isAnonymousId(change.old_visitor_id) &&
  isIdentifier(change.visitor_id) &&
  !isAnonymousId(change.visitor_id) &&
  change.visitor_id !== placeholderVisitor;
export const changesAccount = (change: IdentityChange) =>
  isIdentifier(change.account_id) &&
  change.old_account_id !== change.account_id;
