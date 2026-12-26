import { decryptText } from "@ownside/analytics-js/passphrase-cipher";
import { localStore } from "@ownside/analytics-js/stores";
import type { LayeredStorage } from "@ownside/analytics-js/stores";
import { textOf } from "@ownside/analytics-js/values";
import type { Value } from "@ownside/analytics-js/values";

const base64Prefix = "RS_ENC_v3_";
const ciphers = {
  hightouch: { passphrase: "HTEV", prefix: "HtEvEncrypt:" },
  rudderstack: { passphrase: "Rudder", prefix: "RudderEncrypt:" },
};

const parseText = (text: string) => {
  try {
    const value: Value = JSON.parse(text);
    return textOf(value)?.trim() ? textOf(value) : undefined;
  } catch {
    return text || undefined;
  }
};
const decodeBase64 = (text: string) =>
  new TextDecoder().decode(
    Uint8Array.from(atob(text), (character) => character.codePointAt(0) ?? 0)
  );

/** The name that older versions of this library used. */
export const olderKey = "htev_anonymous_id";

/** The form in which each library stores the identifier under its own name. */
const sources = [
  { cipher: ciphers.hightouch, key: olderKey },
  { key: "ajs_anonymous_id" },
  { cipher: ciphers.rudderstack, encoded: true, key: "rl_anonymous_id" },
];
type Source = (typeof sources)[number];

/** Read an identifier that a library stored as it is, encoded or encrypted. */
const openIdentifier = (stored: string, { cipher, encoded }: Source) => {
  if (!stored.trim()) {
    return;
  }
  try {
    if (encoded && stored.startsWith(base64Prefix)) {
      return parseText(decodeBase64(stored.slice(base64Prefix.length)));
    }
    if (cipher && stored.startsWith(cipher.prefix)) {
      const { passphrase, prefix } = cipher;
      return parseText(
        decryptText(stored.slice(prefix.length), passphrase) ?? ""
      );
    }
  } catch (error) {
    console.error(error);
  }
  return stored;
};

/** Reading an unknown identifier leaves an empty entry, as in the original. */
export const forgetEmptyIdentifiers = () => {
  const store = localStore();
  for (const { key } of sources) {
    if (store.get(key) === null) {
      store.remove(key);
    }
  }
};

/**
 * Continue with the visitor that an older version of this library, Analytics.js
 * or RudderStack knows, in that order.
 */
export const adoptAnonymousId = (stores: LayeredStorage) => {
  for (const source of sources) {
    const stored = textOf(stores.getAndSync(source.key));
    const opened = stored && openIdentifier(stored, source);
    if (opened) {
      return opened;
    }
  }
};
