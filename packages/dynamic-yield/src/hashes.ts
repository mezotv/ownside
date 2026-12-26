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

/** A share from 0 to 1 that is stable for the same text. */
export const share = (text: string) => murmur(text, 0) / word;

/** The 32-bit hash that multiplies by 31 for every character. */
export const wordHash = (text: string) => {
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(1, Math.imul(31, hash) + unitAt(text, index));
  }
  return hash;
};

/** Two hashes joined as the high and low half of a signed 64-bit number. */
export const pairHash = (high: string, low: string) =>
  (
    BigInt(wordHash(high)) * 4_294_967_296n +
    BigInt.asUintN(32, BigInt(wordHash(low)))
  ).toString();

export const random = () => {
  const [value = 0] = crypto.getRandomValues(new Uint32Array(1));
  return value / word;
};

export const randomText = (parts: number) =>
  Array.from({ length: parts }, () => random().toString(36).slice(-4)).join("");
