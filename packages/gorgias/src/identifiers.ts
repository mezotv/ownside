const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** A sortable ID: ten characters of time, then sixteen random ones. */
export const createId = (time = Date.now()) => {
  let rest = time;
  let stamp = "";
  for (let place = 0; place < 10; place += 1) {
    stamp = `${alphabet[rest % 32]}${stamp}`;
    rest = Math.floor(rest / 32);
  }
  const random = crypto.getRandomValues(new Uint8Array(16));
  return stamp + Array.from(random, (byte) => alphabet[byte % 32]).join("");
};
