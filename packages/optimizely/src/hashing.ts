const word = 2 ** 32;
// oxlint-disable-next-line no-bitwise -- The hash is defined on 32-bit words.
const xor = (left: number, right: number) => (left ^ right) >>> 0;
const right = (value: number, bits: number) => Math.floor(value / 2 ** bits);
const rotate = (value: number, bits: number) =>
  (value % 2 ** (32 - bits)) * 2 ** bits + right(value, 32 - bits);
const multiply = (left: number, factor: number) =>
  (Math.imul(left, factor) + word) % word;

const scramble = (block: number) =>
  multiply(rotate(multiply(block, 0xcc_9e_2d_51), 15), 0x1b_87_35_93);

const unitAt = (text: string, index: number) =>
  // oxlint-disable-next-line unicorn/prefer-code-point -- The hash covers UTF-16 units.
  text.charCodeAt(index);

/** MurmurHash3 for 32 bits, over the low byte of every character. */
export const murmur = (text: string, seed: number) => {
  let hash = seed;
  let block = 0;
  let filled = 0;
  for (let index = 0; index < text.length; index += 1) {
    block += (unitAt(text, index) % 256) * 256 ** filled;
    filled += 1;
    if (filled === 4) {
      hash = xor(hash, scramble(block));
      hash = (multiply(rotate(hash, 13), 5) + 0xe6_54_6b_64) % word;
      block = 0;
      filled = 0;
    }
  }
  if (filled) {
    hash = xor(hash, scramble(block));
  }
  hash = xor(hash, text.length);
  hash = multiply(xor(hash, right(hash, 16)), 0x85_eb_ca_6b);
  hash = multiply(xor(hash, right(hash, 13)), 0xc2_b2_ae_35);
  return xor(hash, right(hash, 16));
};

const seeds = { bucketing: 1, events: 2_716_770_798, holdback: 0 };
const bucket = (text: string, seed: number) =>
  Math.floor((murmur(text, seed) / word) * 10_000);

/** The point from 0 to 9999 that decides whether a visitor is held back. */
export const holdbackPoint = (visitorId: string, entityId: string | null) =>
  bucket(`${visitorId}${entityId}`, seeds.holdback);
/** The point from 0 to 9999 that selects a variation, experiment or campaign. */
export const bucketPoint = (visitorId: string, entityId: string) =>
  bucket(`${visitorId}${entityId}`, seeds.bucketing);

/** Hash stored events and attributes. The halves are not padded. */
export const hexHash = (text: string) => {
  const bytes = Array.from({ length: text.length }, (_, index) => {
    const code = unitAt(text, index);
    const low = String.fromCodePoint(code % 256);
    return code > 255 ? String.fromCodePoint(right(code, 8)) + low : low;
  });
  const hash = murmur(bytes.join(""), seeds.events);
  return right(hash, 16).toString(16) + (hash % 65_536).toString(16);
};
