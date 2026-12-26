const email =
  /[a-zA-Z0-9._%+-]+(?:@|%40|%2540)[a-zA-Z0-9.%_-]+(?:(?:\.|%2[eE])[a-zA-Z0-9-]+)+/gu;
const card =
  /(?<before>^|[^a-zA-Z0-9*.,-])(?<number>[45*][0-9*]{3}(?<gap>[ -]?)[0-9*]{4}\k<gap>[0-9*]{4}\k<gap>[0-9*]{4})(?<after>$|[^a-zA-Z0-9*.,-])/gu;
const part = "(?:[-A-Za-z0-9+/=_]|=[^=]|={3,})+";
const token = new RegExp(`ey${part}\\.ey${part}\\.${part}`, "gu");

const isCardNumber = (digits: string) => {
  let sum = 0;
  for (const [index, digit] of [...digits].toReversed().entries()) {
    const value = Number(digit) * (index % 2 ? 2 : 1);
    sum += Math.floor(value / 10) + (value % 10);
  }
  return sum % 10 === 0;
};

/** Hide email addresses and payment cards as Contentsquare does. */
export const anonymizeText = (text: string) =>
  text
    .replaceAll(email, "CS_ANONYMIZED_EMAIL")
    .replaceAll(
      card,
      (match, before: string, number: string, _gap: string, after: string) =>
        number.includes("*") || isCardNumber(number.replaceAll(/[ -]/gu, ""))
          ? `${before}CS_ANONYMIZED_PII${after}`
          : match
    );
export const anonymizeTokens = (text: string) =>
  text.replaceAll(token, "CS_ANONYMIZED_JWT");
