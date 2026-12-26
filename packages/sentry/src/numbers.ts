/** Read the whole number that a header starts with. Any other text gives NaN. */
export const leadingInteger = (text: string) =>
  Number(/^\s*(?<digits>[+-]?\d+)/u.exec(text)?.groups?.digits ?? "none");

/** Read the number that a text starts with. Any other text gives NaN. */
export const leadingNumber = (text: string) =>
  Number(
    /^\s*(?<digits>[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)/iu.exec(text)
      ?.groups?.digits ?? "none"
  );
