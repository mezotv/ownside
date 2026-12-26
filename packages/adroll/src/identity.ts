import { md5Hex, sha256Hex } from "@ownside/core/digests";

import type { IdentityPair } from "./encode.js";

const pattern =
  /[a-z\d!#$%&'*+/=?^_`{|}~-]@(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z\d]/u;
export const isEmail = (text: string) => pattern.test(text);
export const isMd5 = (text: string) => /^[a-f\d]{32}$/u.test(text);

export const hashedPairs = (address: string): IdentityPair[] => [
  ["hashed_email", md5Hex(address)],
  ["sha256_email", sha256Hex(address)],
  ["email_domain", address.split("@")[1]],
];
/** The digests of an address, or the MD5 digest that the site supplied. */
export const digestsOf = (value: string): IdentityPair[] => {
  const text = value.trim();
  const address = text.toLowerCase();
  if (isMd5(address)) {
    return [
      ["hashed_email", address],
      ["sha256_email", undefined],
    ];
  }
  if (!isEmail(text)) {
    return [
      ["hashed_email", undefined],
      ["sha256_email", undefined],
    ];
  }
  return hashedPairs(address);
};

const unread =
  "button checkbox color date datetime datetime-local file hidden image month number password radio range reset submit tel time week".split(
    " "
  );
const strict =
  /^[\w!#$%&'*+\-/=?^`{|}~]+(?:\.[\w!#$%&'*+\-/=?^`{|}~]+)*@[\w!#$%&'*+\-/=?^`{|}~]+(?:\.[\w!#$%&'*+\-/=?^`{|}~]+)*\.[a-z]{2,}$/iu;
const example = "name@yourmail.com";

/** The address in a text field, unless the field is private or belongs to another tool. */
export const addressIn = (field: HTMLInputElement) => {
  const names = [field.id, field.name, field.type].map((name) =>
    name.toLowerCase()
  );
  if (
    field.value.length < 8 ||
    unread.includes(field.type.toLowerCase()) ||
    names.some((name) => name.includes("password")) ||
    field.id.toLowerCase().includes("_adrollpoproll") ||
    field.parentElement?.closest('[id*="privy" i]')
  ) {
    return;
  }
  const value = field.value.trim();
  return value.toLowerCase() !== example && strict.test(value)
    ? value
    : undefined;
};
