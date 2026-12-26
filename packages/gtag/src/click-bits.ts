/** How a click ID was attached to a page. Values add up when several apply. */
export const decorations = {
  app: 16,
  fragment: 4,
  obfuscated: 64,
  opener: 32,
  query: 2,
  referrer: 8,
  videoApp: 128,
};
/** Where the tag found a click ID again. */
export const places = {
  cookie: 1,
  navigation: 4,
  opener: 8,
  server: 16,
  storage: 2,
};

/** Combine two sums without counting a value twice. */
export const joinBits = (left: number, right: number) => {
  let sum = 0;
  for (let bit = 1; bit <= Math.max(left, right); bit *= 2) {
    if (Math.floor(left / bit) % 2 === 1 || Math.floor(right / bit) % 2 === 1) {
      sum += bit;
    }
  }
  return sum;
};
