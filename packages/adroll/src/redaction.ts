/** Recognize payment card numbers by length and check digit. */
export const isCardNumber = (text: string) => {
  const digits = text.replaceAll(/\D/gu, "");
  if (digits.length < 13 || digits.length > 19) {
    return false;
  }
  let sum = 0;
  for (const [index, digit] of [...digits].toReversed().entries()) {
    const value = Number(digit) * (index % 2 === 1 ? 2 : 1);
    sum += value > 9 ? value - 9 : value;
  }
  return sum % 10 === 0;
};
export const cardField = /cc_number|credit_card|card_number|cv[cv]_code/u;

export const redactCards = (text: string) =>
  text
    .split(/(?<digits>[\d\-. ]+)/u)
    .map((part) => (isCardNumber(part) ? " <PCI_REDACTED> " : part))
    .join("");

/** Read the name of a parameter as a server does. */
const parameterName = (text: string) => {
  try {
    return decodeURIComponent(text.replaceAll("+", " "));
  } catch {
    return text;
  }
};

/** Remove card numbers from the query of an address. */
export const redactAddress = (address: string) => {
  const [page = "", ...hash] = address.split("#");
  const [path, query, ...rest] = page.split("?");
  if (query === undefined) {
    return address;
  }
  const safe = query.replaceAll(
    /(?<name>[^&=]+)=(?<value>[^&]+)/gu,
    (pair, name: string, value: string) =>
      name !== "adct" &&
      (cardField.test(parameterName(name)) || isCardNumber(unescape(value)))
        ? `${name}=NR_REDACT`
        : pair
  );
  const cleaned = safe === query ? page : [path, safe].join("?");
  return [
    safe === query ? [path, query, ...rest].join("?") : cleaned,
    ...hash,
  ].join("#");
};
