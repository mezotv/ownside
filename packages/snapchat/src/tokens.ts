/** What an identifier stands for. The numbers are part of Snap's token format. */
export const kinds = {
  advertiser: 2,
  click: 1,
  cookie: 3,
  lifecycle: 6,
  local: 4,
  request: 7,
  session: 5,
} as const;
export type Kind = (typeof kinds)[keyof typeof kinds];

/** Where a click ID was found. Other identifiers have source 0. */
export const sources = {
  android: 9,
  app: 1,
  property: 8,
  referrer: 3,
  stored: 7,
  url: 2,
} as const;

export interface Identifier {
  id: string;
  kind: Kind;
  source: number;
  time: number;
  /** Page loads that reused the identifier. */
  uses: number;
}

const uuid =
  /^[\da-f]{8}-[\da-f]{4}-[1-5][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/iu;
export const isUuid = (value: string) => uuid.test(value);

const hexadecimal = /^[\da-f]*$/iu;
const digit = (text: string | undefined) => Number.parseInt(text ?? "0", 16);
const padded = (value: number, length: number) =>
  value.toString(16).padStart(length, "0");
const checksum = (text: string) => {
  let total = 0;
  for (const character of text) {
    total += digit(character);
  }
  return padded(total % 256, 2);
};

// "Snapchat" in hexadecimal.
const base = "536e617063686174";
/** Each part of a record is shifted by another part, which stays as it is. */
const shifted = [
  { from: 0, key: 32, size: 4 },
  { from: 16, key: 18, size: 2 },
  { from: 20, key: 22, size: 2 },
  { from: 36, key: 4, size: 12 },
  { from: 48, key: 24, size: 8 },
];
const shift = (record: string, direction: -1 | 1) => {
  let result = record;
  for (const { from, key, size } of shifted) {
    const secret = result.slice(key, key + size);
    const part = Array.from(result.slice(from, from + size), (value, index) => {
      const offset =
        digit(base[index % 16]) +
        digit(secret[index % secret.length]) +
        index +
        7;
      return padded((((digit(value) + direction * offset) % 16) + 16) % 16, 1);
    }).join("");
    result = result.slice(0, from) + part + result.slice(from + size);
  }
  return result;
};

const short = 48;
const long = 56;
const usable = ({ id, kind, source, time, uses }: Identifier) =>
  isUuid(id) &&
  (kind === kinds.click ? source >= 1 && source <= 9 : source === 0) &&
  time >= 0 &&
  time < 2 ** 48 &&
  uses >= 0 &&
  uses < 2 ** 32;

const encodeRecord = (item: Identifier) => {
  const { id, kind, source, time, uses } = item;
  const record =
    padded((uses ? 128 : 0) + 16 * source + kind, 2) +
    id.toLowerCase().replaceAll("-", "") +
    padded(time, 12) +
    (uses ? padded(uses, 8) : "");
  return shift(checksum(record) + record, 1);
};

/** Pack identifiers into the token that Snap stores and sends. */
export const encodeToken = (items: readonly (Identifier | undefined)[]) => {
  const hex = items
    .filter((item) => item !== undefined)
    .filter(usable)
    .map(encodeRecord)
    .join("");
  const bytes = hex.match(/../gu) ?? [];
  return btoa(bytes.map((byte) => String.fromCodePoint(digit(byte))).join(""))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
};

const isKind = (value: number): value is Kind => value >= 1 && value <= 7;
const decodeRecord = (text: string): Identifier | undefined => {
  if (text.length < short) {
    return;
  }
  const record = shift(text, -1);
  const flags = digit(record.slice(2, 4));
  const counted = flags > 127;
  const end = counted ? long : short;
  const kind = flags % 16;
  if (
    record.length < end ||
    !isKind(kind) ||
    checksum(record.slice(2, end)) !== record.slice(0, 2)
  ) {
    return;
  }
  const id = [
    [4, 12],
    [12, 16],
    [16, 20],
    [20, 24],
    [24, 36],
  ]
    .map(([from, to]) => record.slice(from, to))
    .join("-");
  return {
    id,
    kind,
    source: Math.floor((flags % 128) / 16),
    time: digit(record.slice(36, short)),
    uses: counted ? digit(record.slice(short, long)) : 0,
  };
};

const toHex = (token: string) => {
  if (!/^[\w+/-]*={0,2}$/u.test(token)) {
    return "";
  }
  try {
    const plain = token
      .replaceAll("-", "+")
      .replaceAll("_", "/")
      .replaceAll("=", "");
    return Array.from(atob(plain), (character) =>
      padded(character.codePointAt(0) ?? 0, 2)
    ).join("");
  } catch {
    return "";
  }
};

/** Read the identifiers of a token. Reading stops at the first damaged record. */
export const decodeToken = (token: string) => {
  const hex = toHex(token);
  const items: Identifier[] = [];
  let position = 0;
  while (position < hex.length) {
    const item = decodeRecord(hex.slice(position, position + long));
    if (!item || !hexadecimal.test(item.id.replaceAll("-", ""))) {
      break;
    }
    items.push(item);
    position += item.uses ? long : short;
  }
  return items;
};
