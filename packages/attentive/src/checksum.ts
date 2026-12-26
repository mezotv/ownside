const word = 2 ** 32;
// oxlint-disable-next-line no-bitwise -- The checksum is defined on 32-bit words.
const xor = (left: number, right: number) => (left ^ right) >>> 0;
const right = (value: number, bits: number) => Math.floor(value / 2 ** bits);
const rotate = (value: number, bits: number) =>
  (value % 2 ** (32 - bits)) * 2 ** bits + right(value, 32 - bits);
const multiply = (left: number, factor: number) =>
  (Math.imul(left, factor) + word) % word;
const mix = (block: number) =>
  multiply(rotate(multiply(block, 0xcc_9e_2d_51), 15), 0x1b_87_35_93);

/** MurmurHash3 for 32 bits with seed 0, over the low byte of every UTF-16 unit. */
export const checksum = (text: string) => {
  let hash = 0;
  for (let start = 0; start < text.length; start += 4) {
    let block = 0;
    const size = Math.min(4, text.length - start);
    for (let index = 0; index < size; index += 1) {
      // oxlint-disable-next-line unicorn/prefer-code-point -- The hash covers UTF-16 units.
      block += (text.charCodeAt(start + index) % 256) * 256 ** index;
    }
    hash = xor(hash, mix(block));
    if (size === 4) {
      hash = (multiply(rotate(hash, 13), 5) + 0xe6_54_6b_64) % word;
    }
  }
  hash = xor(hash, text.length);
  hash = multiply(xor(hash, right(hash, 16)), 0x85_eb_ca_6b);
  hash = multiply(xor(hash, right(hash, 13)), 0xc2_b2_ae_35);
  return xor(hash, right(hash, 16));
};

/** The UTC minute that every checksum covers. Its parts are not padded. */
export const minuteStamp = (date = new Date()) =>
  [
    date.getUTCFullYear(),
    date.getUTCMonth() + 1,
    date.getUTCDate(),
    date.getUTCHours(),
    date.getUTCMinutes(),
  ].join("-");
