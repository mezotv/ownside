import {
  decryptText,
  encryptText,
} from "@ownside/analytics-js/passphrase-cipher";

import { isText } from "./values.js";
import type { Value } from "./values.js";

const prefix = "RS_ENC_v3_";
const legacyPrefix = "RudderEncrypt:";
// The vendor uses this public constant. It hides values but does not protect them.
const legacyPassphrase = "Rudder";

export const toBase64 = (text: string) =>
  btoa(
    Array.from(new TextEncoder().encode(text), (byte) =>
      String.fromCodePoint(byte)
    ).join("")
  );
const fromBase64 = (text: string) =>
  new TextDecoder().decode(
    Uint8Array.from(atob(text), (character) => character.codePointAt(0) ?? 0)
  );

export interface Cipher {
  decrypt: (text: string) => string;
  encrypt: (text: string) => string;
}
/** The current format is plain base64 with a prefix. */
export const currentCipher: Cipher = {
  decrypt: (text) =>
    text.startsWith(prefix) ? fromBase64(text.slice(prefix.length)) : text,
  encrypt: (text) => prefix + toBase64(text),
};
export const legacyCipher: Cipher = {
  decrypt: (text) =>
    text.startsWith(legacyPrefix)
      ? decryptText(text.slice(legacyPrefix.length), legacyPassphrase)
      : text,
  encrypt: (text) => legacyPrefix + encryptText(text, legacyPassphrase),
};
export const plainCipher: Cipher = {
  decrypt: (text) => text,
  encrypt: (text) => text,
};

const open = (text: string) =>
  currentCipher.decrypt(legacyCipher.decrypt(text));
/** Read a value of any SDK version. Old versions could seal a value twice. */
export const openAny = (stored: string): Value => {
  let value: Value = JSON.parse(open(stored));
  while (isText(value)) {
    const opened = open(value);
    if (opened === value) {
      break;
    }
    value = JSON.parse(opened);
  }
  return value;
};
