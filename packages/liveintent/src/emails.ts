import { md5Hex, sha1Hex, sha256Hex } from "@ownside/core/digests";

const address = String.raw`[\w.%+-]+@[a-z\d.-]+\.[a-z]{2,}`;
const encodedAddress = String.raw`(?:[\w.-]|%25|%2b)+%40[a-z\d.-]+\.[a-z]{2,}`;
const digest = String.raw`[a-f\d]{32,64}`;
const edge = String.raw`[\s'"]*`;
const anywhere = new RegExp(
  String.raw`\b(?:${address}|${encodedAddress})\b`,
  "giu"
);
const anywhereOrDigest = new RegExp(
  String.raw`\b(?:${address}|${encodedAddress}|${digest})\b`,
  "giu"
);
const entire = new RegExp(
  `^${edge}(?<text>${digest}|${address}|${encodedAddress})${edge}$`,
  "iu"
);

const hashes = (email: string) => {
  const value = email.toLowerCase();
  return {
    md5: md5Hex(value),
    sha1: sha1Hex(value),
    sha256: sha256Hex(value),
  };
};
export type EmailHashes = ReturnType<typeof hashes>;
export interface EmailHash {
  type: keyof EmailHashes;
  value: string;
}
/** An address, or a digest that the site computed. */
export type FoundEmail =
  | { type: "hashed"; value: EmailHash }
  | { type: "raw"; value: string };

const kinds = new Map<number, EmailHash["type"]>([
  [32, "md5"],
  [40, "sha1"],
  [64, "sha256"],
]);
const plain = (match: string) =>
  match.includes("@") ? match : decodeURIComponent(match);
const classify = (match: string): FoundEmail[] => {
  if (/@|%40/u.test(match)) {
    return [{ type: "raw", value: plain(match) }];
  }
  const type = kinds.get(match.length);
  return type ? [{ type: "hashed", value: { type, value: match } }] : [];
};

/** Accept text that holds only an address or a digest. */
export const emailIn = (input: string): FoundEmail | undefined => {
  const text = entire.exec(input)?.groups?.text;
  return text ? classify(text)[0] : undefined;
};
export const emailsWithin = (input: string) =>
  (input.match(anywhereOrDigest) ?? []).flatMap(classify);

export const digestsOf = (found: FoundEmail): EmailHash[] => {
  if (found.type === "hashed") {
    return [found.value];
  }
  const { md5, sha1, sha256 } = hashes(found.value);
  return [
    { type: "md5", value: md5 },
    { type: "sha1", value: sha1 },
    { type: "sha256", value: sha256 },
  ];
};

/** Replace every address in a value with its MD5 digest and return the digests. */
export const hashEmbedded = (input: string) => {
  const found: EmailHashes[] = [];
  const value = input.replaceAll(anywhere, (match) => {
    const digests = hashes(plain(match));
    found.push(digests);
    return digests.md5;
  });
  return { found, value };
};

/** Addresses never appear in event data. Only their digests are sent. */
export const maskEmails = (input: string) =>
  input.replaceAll(anywhere, "*********");

/** Every address in a query value is replaced with its digest. */
export const protect = (input: string) => hashEmbedded(input).value;
