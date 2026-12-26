import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, parseFields } from "@ownside/core/values";

import type { Config } from "./config.js";
import type { ConsentTiers } from "./consent-tiers.js";
import { inOrder } from "./field-order.js";
import type { Identity } from "./identity.js";
import {
  accountSeparator,
  isIdentifier,
  placeholderVisitor,
} from "./identity.js";
import type { SignedMetadata } from "./signed-metadata.js";
import { checksumOf } from "./squeeze.js";
import type { IdentityChange, MetadataChange } from "./topics.js";
import { version } from "./version.js";

const languageOf = () =>
  (navigator.languages[0] ?? navigator.language ?? "").replaceAll("-", "_");
const twoDigits = (value: number) => String(value).padStart(2, "0");
const today = () => {
  const now = new Date();
  return `${twoDigits(now.getDate())}/${twoDigits(now.getMonth() + 1)}/${now.getFullYear()}`;
};
/** Keep only what JSON can carry. */
const plain = (fields: Fields): Fields =>
  parseFields(JSON.stringify(fields)) ?? {};
/** The server compares a checksum of this text, so the order matters. */
const ordered = (fields: Fields) =>
  inOrder("visitor account parentAccount date version selfHosted", fields);

interface MetadataOptions {
  config: Config;
  consent: ConsentTiers;
  identity: Identity;
  onChange: (change: MetadataChange) => void;
  signed: SignedMetadata;
}
/** What the page says about its visitor and account. */
export const createMetadata = ({
  config,
  consent,
  identity,
  onChange,
  signed,
}: MetadataOptions) => {
  let current = ordered({
    account: {},
    date: null,
    parentAccount: {},
    selfHosted: false,
    version: null,
    visitor: {},
  });
  let hash: number | undefined;
  const describe = (options: Fields): Fields => {
    const visitor = { ...fieldsOf(options.visitor) };
    const account = { ...fieldsOf(options.account) };
    const parentAccount = { ...fieldsOf(options.parentAccount) };
    if (visitor.id === placeholderVisitor) {
      delete visitor.id;
    }
    if (isIdentifier(account.id) && isIdentifier(parentAccount.id)) {
      const id = String(account.id);
      if (id.includes(accountSeparator)) {
        [parentAccount.id] = id.split(accountSeparator);
      } else {
        account.id = `${String(parentAccount.id)}${accountSeparator}${id}`;
      }
    }
    if (isIdentifier(account.id)) {
      account.id = String(account.id);
    }
    visitor.id = isIdentifier(visitor.id)
      ? String(visitor.id)
      : identity.ensureVisitor();
    visitor.language = languageOf();
    return {
      account: plain(account),
      date: today(),
      parentAccount: plain(parentAccount),
      version,
      visitor: plain(visitor),
    };
  };
  const hashChanged = (next: number) => {
    const previous = hash ?? identity.read("meta");
    return String(previous) !== String(next);
  };
  return {
    current: () => current,
    /** Keep the metadata in step with a visitor that was identified by its ID alone. */
    follow(change: IdentityChange) {
      if (change.wasCleared) {
        identity.forget("meta");
        current = ordered({
          account: {},
          date: null,
          parentAccount: {},
          selfHosted: null,
          version: null,
          visitor: { id: change.visitor_id },
        });
        return;
      }
      for (const [name, id] of [
        ["visitor", change.visitor_id],
        ["account", change.account_id],
      ] as const) {
        const isGone = id === undefined;
        config.setPageField(
          name,
          isGone ? undefined : { ...config.pageFields(name), id }
        );
        current = {
          ...current,
          [name]: isGone ? {} : { ...fieldsOf(current[name]), id },
        };
      }
    },
    /** With `isSilent` nobody hears about it, as with news from another frame. */
    update(options: Value, isSilent = false) {
      if (!consent.allowsIdentity()) {
        return;
      }
      const source = fieldsOf(options);
      const claims = signed.accept(source);
      const next = ordered(describe(claims ?? source));
      const before = JSON.stringify(current);
      config.setPage(next);
      current = next;
      const stored = JSON.stringify(next);
      const visitor = fieldsOf(next.visitor);
      const account = fieldsOf(next.account);
      if (isIdentifier(visitor.id)) {
        identity.identify(visitor.id, account.id);
        visitor.id = identity.visitor();
        account.id = identity.account();
      }
      const nextHash = checksumOf(JSON.stringify(next));
      const changed = hashChanged(nextHash);
      hash = nextHash;
      if (changed) {
        identity.write("meta", nextHash);
      }
      if (!isSilent) {
        onChange({
          hashChanged: changed,
          options: next,
          storeChanged: before !== stored,
        });
      }
    },
  };
};
export type Metadata = ReturnType<typeof createMetadata>;
