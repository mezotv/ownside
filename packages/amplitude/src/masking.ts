export const maskAttribute = "data-amp-mask";
export const maskedText = "*****";
const patterns = [
  /\b(?:\d[ -]*?){13,16}\b/gu,
  /\d{3}-?\d{2}-?\d{4}/gu,
  // Without the look back, a long word without an address takes quadratic time.
  /(?<![^\s@])[^\s@]+@[^\s@.]+\.[^\s@]+/gu,
];

/** Hide card numbers, social security numbers, email addresses and the given patterns. */
export const maskPersonal = (text: string, extra: readonly RegExp[] = []) => {
  let masked = text;
  for (const pattern of [...patterns, ...extra]) {
    masked = masked.replace(pattern, maskedText);
  }
  return masked;
};

export const pageTitle = (mask: (text: string) => string = maskPersonal) => {
  if (!document.title) {
    return "";
  }
  return document.querySelector("title")?.hasAttribute(maskAttribute)
    ? maskedText
    : mask(document.title);
};
