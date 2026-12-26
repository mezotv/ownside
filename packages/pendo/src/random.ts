const letters = "abcdefghijklmnopqrstuvwxyz";
const alphabet = `${letters}${letters.toUpperCase()}1234567890`;

/** Random letters and digits, as Pendo uses for its identifiers. */
export const randomText = (length: number) =>
  Array.from({ length }, () =>
    alphabet.charAt(Math.floor(Math.random() * alphabet.length))
  ).join("");

let count = 0;
/** A number that is unique on this page. */
export const uniqueId = (prefix = "") => {
  count += 1;
  return `${prefix}${count}`;
};
