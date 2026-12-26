const digits = () => `${Math.random().toString(16)}000000000`.slice(2, 10);

/** A random ID of 16 hexadecimal digits. */
export const randomPart = () => digits() + digits();

/** Lucky Orange IDs start with the site and the time in milliseconds. */
export const createId = (siteId: string, time: number) =>
  `${siteId}-${time}-${randomPart()}`;

/** The site that an ID belongs to. An unknown format gives undefined. */
export const siteOf = (id: string) => {
  const parts = id.split("-");
  return parts.length === 3 && !/[:@]/u.test(id) ? parts[0] : undefined;
};

/** The 32-bit string hash that names pages and document trees. */
export const textHash = (text: string) => {
  let hash = 5381;
  for (let index = text.length - 1; index >= 0; index -= 1) {
    // Bitwise arithmetic keeps the hash within 32 bits.
    // oxlint-disable-next-line no-bitwise, unicorn/prefer-code-point
    hash = (hash * 33) ^ text.charCodeAt(index);
  }
  // oxlint-disable-next-line no-bitwise
  return hash >>> 0;
};
