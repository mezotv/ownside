/**
 * Synchronous digests for tags that hash an identifier while a page unloads or
 * before the next command runs. Web Crypto is asynchronous and is missing in
 * insecure contexts. Prefer "@ownside/core/crypto" everywhere else.
 */
const word = 2 ** 32;
// oxlint-disable-next-line no-bitwise -- Digests are defined on 32-bit words.
const xor = (left: number, right: number) => (left ^ right) >>> 0;
// oxlint-disable-next-line no-bitwise -- Digests are defined on 32-bit words.
const and = (left: number, right: number) => (left & right) >>> 0;
// oxlint-disable-next-line no-bitwise -- Digests are defined on 32-bit words.
const or = (left: number, right: number) => (left | right) >>> 0;
// oxlint-disable-next-line no-bitwise -- Digests are defined on 32-bit words.
const not = (value: number) => ~value >>> 0;
const right = (value: number, bits: number) => Math.floor(value / 2 ** bits);
const rotateRight = (value: number, bits: number) =>
  or(right(value, bits), (value % 2 ** bits) * 2 ** (32 - bits));
const rotateLeft = (value: number, bits: number) =>
  rotateRight(value, 32 - bits);
const add = (...values: number[]) => {
  let total = 0;
  for (const value of values) {
    total = (total + value) % word;
  }
  return total;
};

type Input = string | Uint8Array;
const bytesOf = (input: Input) =>
  input instanceof Uint8Array ? input : new TextEncoder().encode(input);

// The bytes, a one bit, zeros and the length in bits, in 64-byte blocks.
const pad = (input: Input, littleEndian: boolean) => {
  const bytes = bytesOf(input);
  const size = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(size);
  padded.set(bytes);
  padded[bytes.length] = 128;
  const view = new DataView(padded.buffer);
  const bits = bytes.length * 8;
  const high = Math.floor(bits / word);
  const low = bits % word;
  view.setUint32(size - 8, littleEndian ? low : high, littleEndian);
  view.setUint32(size - 4, littleEndian ? high : low, littleEndian);
  return view;
};

const encode = (state: readonly number[], littleEndian: boolean) => {
  const view = new DataView(new ArrayBuffer(state.length * 4));
  for (const [index, value] of state.entries()) {
    view.setUint32(index * 4, value, littleEndian);
  }
  return Array.from(new Uint8Array(view.buffer), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
};

type Round = (
  state: readonly number[],
  words: readonly number[]
) => readonly number[];
const digest = (
  text: Input,
  initial: readonly number[],
  littleEndian: boolean,
  round: Round
) => {
  const view = pad(text, littleEndian);
  let state = initial;
  for (let offset = 0; offset < view.byteLength; offset += 64) {
    const words = Array.from({ length: 16 }, (_, index) =>
      view.getUint32(offset + index * 4, littleEndian)
    );
    const next = round(state, words);
    state = state.map((value, index) => add(value, next[index] ?? 0));
  }
  return encode(state, littleEndian);
};

const primes = (count: number) => {
  const found: number[] = [];
  for (let candidate = 2; found.length < count; candidate += 1) {
    if (found.every((prime) => candidate % prime)) {
      found.push(candidate);
    }
  }
  return found;
};
const fraction = (value: number) => Math.floor((value % 1) * word);

// Both tables are the leading fractional bits of roots of the first primes.
const sha256Start = primes(8).map((prime) => fraction(Math.sqrt(prime)));
const sha256Keys = primes(64).map((prime) => fraction(Math.cbrt(prime)));
const sha256Round: Round = (state, block) => {
  const words = [...block];
  for (let index = 16; index < 64; index += 1) {
    const early = words[index - 15] ?? 0;
    const late = words[index - 2] ?? 0;
    words.push(
      add(
        words[index - 16] ?? 0,
        words[index - 7] ?? 0,
        xor(
          xor(rotateRight(early, 7), rotateRight(early, 18)),
          right(early, 3)
        ),
        xor(xor(rotateRight(late, 17), rotateRight(late, 19)), right(late, 10))
      )
    );
  }
  let current = [...state];
  for (const [index, value] of words.entries()) {
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0] = current;
    const first = add(
      h,
      xor(xor(rotateRight(e, 6), rotateRight(e, 11)), rotateRight(e, 25)),
      xor(and(e, f), and(not(e), g)),
      sha256Keys[index] ?? 0,
      value
    );
    const second = add(
      xor(xor(rotateRight(a, 2), rotateRight(a, 13)), rotateRight(a, 22)),
      xor(xor(and(a, b), and(a, c)), and(b, c))
    );
    current = [add(first, second), a, b, c, add(d, first), e, f, g];
  }
  return current;
};

/** SHA-256 of the UTF-8 text, in lowercase hex. */
export const sha256Hex = (text: string) =>
  digest(text, sha256Start, false, sha256Round);

const fromHex = (hex: string) =>
  Uint8Array.from({ length: hex.length / 2 }, (_, index) =>
    Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  );

const sha256Bytes = (input: Uint8Array) =>
  digest(input, sha256Start, false, sha256Round);

/** HMAC-SHA256 of the UTF-8 text with a UTF-8 key, in lowercase hex. */
export const hmacSha256Hex = (key: string, text: string) => {
  const encoded = bytesOf(key);
  const block = new Uint8Array(64);
  block.set(encoded.length > 64 ? fromHex(sha256Bytes(encoded)) : encoded);
  const seal = (mask: number, content: Uint8Array) => {
    const input = new Uint8Array(64 + content.length);
    input.set(block.map((byte) => xor(byte, mask)));
    input.set(content, 64);
    return sha256Bytes(input);
  };
  return seal(0x5c, fromHex(seal(0x36, bytesOf(text))));
};

const legacyStart = [
  0x67_45_23_01, 0xef_cd_ab_89, 0x98_ba_dc_fe, 0x10_32_54_76,
];
const sha1Keys = [2, 3, 5, 10].map((value) =>
  Math.floor(Math.sqrt(value) * 2 ** 30)
);
const sha1Mix = (stage: number, b: number, c: number, d: number) => {
  if (stage === 0) {
    return or(and(b, c), and(not(b), d));
  }
  return stage === 2
    ? or(or(and(b, c), and(b, d)), and(c, d))
    : xor(xor(b, c), d);
};
const sha1Round: Round = (state, block) => {
  const words = [...block];
  for (let index = 16; index < 80; index += 1) {
    const mixed = [3, 8, 14, 16].map((back) => words[index - back] ?? 0);
    const [first = 0, second = 0, third = 0, fourth = 0] = mixed;
    words.push(rotateLeft(xor(xor(first, second), xor(third, fourth)), 1));
  }
  let current = [...state];
  for (const [index, value] of words.entries()) {
    const [a = 0, b = 0, c = 0, d = 0, e = 0] = current;
    const stage = Math.floor(index / 20);
    const next = add(
      rotateLeft(a, 5),
      sha1Mix(stage, b, c, d),
      e,
      sha1Keys[stage] ?? 0,
      value
    );
    current = [next, a, rotateLeft(b, 30), c, d];
  }
  return current;
};

/** SHA-1 of the UTF-8 text, in lowercase hex. For vendor protocols only. */
export const sha1Hex = (text: string) =>
  digest(text, [...legacyStart, 0xc3_d2_e1_f0], false, sha1Round);

const md5Keys = Array.from({ length: 64 }, (_, index) =>
  Math.floor(Math.abs(Math.sin(index + 1)) * word)
);
const md5Shifts = [
  [7, 12, 17, 22],
  [5, 9, 14, 20],
  [4, 11, 16, 23],
  [6, 10, 15, 21],
];
const md5Step = (index: number, b: number, c: number, d: number) => {
  switch (Math.floor(index / 16)) {
    case 0: {
      return { mixed: or(and(b, c), and(not(b), d)), position: index };
    }
    case 1: {
      const position = (5 * index + 1) % 16;
      return { mixed: or(and(d, b), and(not(d), c)), position };
    }
    case 2: {
      return { mixed: xor(xor(b, c), d), position: (3 * index + 5) % 16 };
    }
    default: {
      return { mixed: xor(c, or(b, not(d))), position: (7 * index) % 16 };
    }
  }
};
const md5Round: Round = (state, words) => {
  let current = [...state];
  for (const [index, key] of md5Keys.entries()) {
    const [a = 0, b = 0, c = 0, d = 0] = current;
    const { mixed, position } = md5Step(index, b, c, d);
    const shift = md5Shifts[Math.floor(index / 16)]?.[index % 4] ?? 0;
    const sum = add(a, mixed, key, words[position] ?? 0);
    current = [d, add(b, rotateLeft(sum, shift)), b, c];
  }
  return current;
};

/** MD5 of the UTF-8 text, in lowercase hex. For vendor protocols only. */
export const md5Hex = (text: string) =>
  digest(text, legacyStart, true, md5Round);

/** MD5 of raw bytes. For vendor protocols only. */
export const md5Bytes = (input: Uint8Array) =>
  fromHex(digest(input, legacyStart, true, md5Round));
