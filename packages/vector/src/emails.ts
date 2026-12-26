import { md5Hex, sha1Hex, sha256Hex } from "@ownside/core/digests";

const address = String.raw`[\w.%+-]+@[a-z\d.-]+\.[a-z]{2,}`;
const encodedAddress = String.raw`(?:[\w.+-]|%(?!40)[\da-f]{2})+%40(?:[a-z\d.-]|%2d|%2e)+\.[a-z]{2,}`;
const edge = String.raw`[\s'"]*`;
const anywhere = new RegExp(
  String.raw`\b(?:${encodedAddress}|${address})\b`,
  "giu"
);
const entire = new RegExp(
  `^${edge}(?:${encodedAddress}|${address})${edge}$`,
  "iu"
);
const digest = new RegExp(
  `^${edge}(?<digest>[\\da-f]{64}|[\\da-f]{40}|[\\da-f]{32})${edge}$`,
  "iu"
);

const decode = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};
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
  kind: keyof EmailHashes;
  value: string;
}

const kinds = new Map<number, EmailHash["kind"]>([
  [32, "md5"],
  [40, "sha1"],
  [64, "sha256"],
]);
/** Accept an address, which is hashed here, or a digest that the site computed. */
export const emailHashes = (input: string): EmailHash[] => {
  const supplied = digest.exec(input)?.groups?.digest;
  const kind = supplied && kinds.get(supplied.length);
  if (supplied && kind) {
    return [{ kind, value: supplied }];
  }
  const raw = entire.test(input) && input.match(anywhere)?.[0];
  if (!raw) {
    return [];
  }
  const { md5, sha1, sha256 } = hashes(raw.includes("@") ? raw : decode(raw));
  return [
    { kind: "md5", value: md5 },
    { kind: "sha1", value: sha1 },
    { kind: "sha256", value: sha256 },
  ];
};

/** Replace every address in a value with its MD5 digest and return the digests. */
export const hashEmbedded = (input: string) => {
  const found: EmailHashes[] = [];
  const value = input.replaceAll(anywhere, (match) => {
    const digests = hashes(match.includes("@") ? match : decode(match));
    found.push(digests);
    return digests.md5;
  });
  return { found, value };
};

/** Addresses never appear in event data. Only their digests are sent. */
export const maskEmails = (input: string) =>
  input.replaceAll(anywhere, "*********");

/** A query value that consists only of an address is replaced with its digest. */
export const protect = (input: string) => {
  const [email] = entire.test(input) ? hashEmbedded(input).found : [];
  return email ? email.md5 : input;
};
