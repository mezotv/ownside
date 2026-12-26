/** The 32-bit hash that the dashboard uses to group equal texts. */
export const hashText = (text: string | undefined) => {
  let hash = 0;
  for (let index = 0; index < (text ?? "").length; index += 1) {
    // oxlint-disable-next-line unicorn/prefer-code-point -- the hash covers UTF-16 units
    hash = Math.imul(31 * hash + (text ?? "").charCodeAt(index), 1);
  }
  return hash;
};

/** Combine hashes. The order matters. */
export const combineHashes = ([first = 0, ...rest]: readonly number[]) => {
  let hash = first;
  for (const next of rest) {
    // oxlint-disable-next-line no-bitwise -- the protocol defines the hash with shifts
    const mixed = next + 2_654_435_769 + (hash << 6) + (hash >> 2);
    // oxlint-disable-next-line no-bitwise -- the protocol defines the hash with xor
    hash ^= mixed;
  }
  return hash;
};
