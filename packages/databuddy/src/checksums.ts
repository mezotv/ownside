// Both checksums are defined on 32-bit integers and UTF-16 units.
// oxlint-disable-next-line no-bitwise -- See above.
const xor = (left: number, right: number) => left ^ right;
// oxlint-disable-next-line no-bitwise -- See above.
const shift = (value: number, bits: number) => value >>> bits;
const unitsOf = (text: string) =>
  text.split("").map((unit) => unit.codePointAt(0) ?? 0);

const firstPrime = 0x85_eb_ca_6b;
const secondPrime = 0xc2_b2_ae_35;
const scramble = (value: number, bits: number, prime: number) =>
  Math.imul(xor(value, shift(value, bits)), prime);

/** The cyrb53 checksum in base 36. It marks a click ID without storing it. */
export const fingerprint = (name: string, value: string) => {
  let low = 0xde_ad_be_ef;
  let high = 0x41_c6_ce_57;
  for (const unit of unitsOf(`${name}=${value}`)) {
    low = Math.imul(xor(low, unit), 0x9e_37_79_b1);
    high = Math.imul(xor(high, unit), 0x5f_35_64_95);
  }
  low = xor(scramble(low, 16, firstPrime), scramble(high, 13, secondPrime));
  high = xor(scramble(high, 16, firstPrime), scramble(low, 13, secondPrime));
  return (2 ** 32 * (shift(high, 0) % 2 ** 21) + shift(low, 0)).toString(36);
};

/** Place a session between 0 and 1, so that every page of it makes the same choice. */
export const sessionShare = (sessionId: string) => {
  let hash = 0x81_1c_9d_c5;
  for (const unit of unitsOf(sessionId)) {
    hash = Math.imul(xor(hash, unit), 0x01_00_01_93);
  }
  hash = scramble(hash, 16, firstPrime);
  hash = scramble(hash, 13, secondPrime);
  return shift(xor(hash, shift(hash, 16)), 0) / 2 ** 32;
};
