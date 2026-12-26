/** The number that a text starts with, such as 12.5 in "12.5px", or NaN. */
export const leadingNumber = (text: string | null | undefined) =>
  Number(
    /^\s*(?<amount>[-+]?(?:\d+\.?\d*|\.\d+))/u.exec(text ?? "")?.groups
      ?.amount ?? Number.NaN
  );
/** The whole part of the number that a text starts with, or NaN. */
export const leadingInteger = (text: string | null | undefined) =>
  Math.trunc(leadingNumber(text));
