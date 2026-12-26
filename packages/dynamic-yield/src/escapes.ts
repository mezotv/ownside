/** The reverse of `escapeText`. */
export const unescapeText = (text: string) =>
  text
    .replaceAll(/%u(?<code>[\da-f]{4})/giu, (_match, code: string) =>
      String.fromCodePoint(Number(`0x${code}`))
    )
    .replaceAll(/%(?<code>[\da-f]{2})/giu, (_match, code: string) =>
      String.fromCodePoint(Number(`0x${code}`))
    );
/** The encoding of the browser's old `escape` function. */
export const escapeText = (text: string) =>
  text.replaceAll(/[^\w@*+\-./]/gu, (found) =>
    Array.from({ length: found.length }, (_item, index) => {
      // oxlint-disable-next-line unicorn/prefer-code-point -- The encoding covers UTF-16 units.
      const code = found.charCodeAt(index);
      const hex = code.toString(16).toUpperCase();
      return code < 256
        ? `%${hex.padStart(2, "0")}`
        : `%u${hex.padStart(4, "0")}`;
    }).join("")
  );
