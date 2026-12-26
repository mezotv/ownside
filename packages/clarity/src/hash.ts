// oxlint-disable-next-line no-bitwise -- The checksum is defined on 32-bit words.
const mix = (sum: number, code: number) => Math.imul(sum, 33) ^ code;

/** Hash text into the short base-36 form used for selectors and checksums. */
export const hashText = (text: string, bits?: number) => {
  const sums: [number, number] = [5381, 5381];
  for (let index = 0; index < text.length; index += 1) {
    const lane = index % 2 ? 1 : 0;
    // oxlint-disable-next-line unicorn/prefer-code-point -- The checksum covers UTF-16 units.
    sums[lane] = mix(sums[lane], text.charCodeAt(index));
  }
  const value = Math.abs(sums[0] + 11_579 * sums[1]);
  return (bits ? value % 2 ** bits : value).toString(36);
};
