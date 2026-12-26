import { sha256Hex } from "@ownside/core/digests";

const mailbox =
  /^[\w.!#$%&'*+/=?^`{|}~-]+@[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)*$/iu;
const phone = /^\+?\(?\d{3}\)?[-\s.]?\d{3}[-\s.]?\d{4,6}$/u;
export const isEmail = (text: string) => mailbox.test(text);
export const isPhone = (text: string) => phone.test(text);
export const isDigest = (text: string) => /^[\da-f]{64}$/iu.test(text);

const dialled = (text: string) => sha256Hex(text.replaceAll(/^0+|\D/gu, ""));
/** Hash a phone number. A national number gets one hash per country code. */
export const phoneDigests = (text: string, codes: readonly string[] = []) => {
  if (text.trim().startsWith("+")) {
    return [dialled(text.trim())];
  }
  return [
    ...new Set([...codes, "1"].map((code) => dialled(`${code}${text}`.trim()))),
  ];
};
export const emailDigest = (text: string) =>
  sha256Hex(text.trim().toLowerCase());

const sounds = Object.entries({
  1: "BFPV",
  2: "CGJKQSXZ",
  3: "DT",
  4: "L",
  5: "MN",
  6: "R",
});
/** A Soundex code. Vowels, H and W all separate two equal sounds, as Snap expects. */
export const soundex = (text: string) => {
  const letters = text.toUpperCase().replaceAll(/[^A-Z]/gu, "");
  let code = letters.slice(0, 1);
  let previous = "";
  for (const letter of letters.slice(1)) {
    const sound = sounds.find(([, members]) => members.includes(letter))?.[0];
    const current = sound ?? (/[HW]/u.test(letter) ? "silent" : "vowel");
    if (sound && current !== previous) {
      code += sound;
    }
    previous = current;
  }
  return code && code.padEnd(4, "0").slice(0, 4);
};

const found = {
  email:
    /[\w.+-]*[a-z\d_]@[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)*/giu,
  phone:
    /(?<![a-z\d\-.])(?:\+[\s(]*1[\s().-]*)?\d{3}[\s).-]+\d{3}[\s).-]+\d{4}(?![a-z\d\-.])/giu,
  security:
    /(?<![\d\-.])(?!666|000|9\d{2})\d{3}-(?!00)\d{2}-(?!0{4})\d{4}(?![\d\-.])/gu,
};
const marked = (kind: string) => (match: string) =>
  `$[${kind}${sha256Hex(match)}]$`;
/** Replace email addresses, phone numbers and social security numbers with hashes. */
export const maskContacts = (text: string) =>
  text
    .replaceAll(found.email, marked("E"))
    .replaceAll(found.phone, marked("P"))
    .replaceAll(found.security, marked("S"));
