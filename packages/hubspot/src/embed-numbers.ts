const whole = /^\s*[+-]?\d+/u;
const decimal = /^\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/iu;
const startOf = (text: string, pattern: RegExp) =>
  Number(pattern.exec(text)?.[0] ?? Number.NaN);

/** The whole number with which a text starts, such as 12 for `12.5px`. */
export const wholeNumberOf = (text: string) => startOf(text, whole);
/** The number with which a text starts, such as 12.5 for `12.5px`. */
export const numberOf = (text: string) => startOf(text, decimal);
