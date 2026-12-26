/** Networks that PostHog recognizes: Visa, Mastercard, Discover, Amex, Diners and JCB. */
const cardNumber =
  /^(?:4\d{12}(?:\d{3}){0,2}|5[1-5]\d{14}|2(?:22[1-9]|2[3-9]\d|[3-6]\d{2}|7[01]\d|720)\d{12}|6(?:011|5\d{2})\d{12}|3[47]\d{13}|3(?:0[0-5]|[68]\d)\d{11}|(?:2131|1800|35\d{3})\d{11})$/u;
const socialSecurity = /^\d{3}-?\d{2}-?\d{4}$/u;
const digitRun = /\d[\d\s-]*\d/gu;
const uuid = /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/giu;
const escaped = /(?:%[\da-f]{2})+/giu;
/** Longer text is treated as sensitive instead of being searched. */
export const textLimit = 100_000;
const encodedLimit = 4096;
const maxDecodes = 4;

const passesChecksum = (digits: string) => {
  let sum = 0;
  for (const [index, digit] of [...digits].toReversed().entries()) {
    const value = Number(digit) * (index % 2 === 1 ? 2 : 1);
    sum += value > 9 ? value - 9 : value;
  }
  return sum % 10 === 0;
};
const isCard = (digits: string) =>
  cardNumber.test(digits) && passesChecksum(digits);

const isInUuid = (text: string, start: number, end: number) =>
  [...text.slice(Math.max(0, start - 36), end + 36).matchAll(uuid)].some(
    ({ 0: found, index }) => {
      const first = Math.max(0, start - 36) + index;
      return first <= start && first + found.length >= end;
    }
  );

/** Find how many groups, counted from the first, form one card number. */
const cardLength = (groups: readonly string[]) => {
  let digits = "";
  let length = 0;
  for (const [index, group] of groups.slice(0, 5).entries()) {
    digits += group;
    if (digits.length > 19) {
      break;
    }
    if (isCard(digits)) {
      length = index + 1;
    }
  }
  return length;
};

/** Remove payment card numbers, including those written in groups. */
export const removeCards = (text: string) =>
  text.replaceAll(digitRun, (run, start: number) => {
    if (isInUuid(text, start, start + run.length)) {
      return run;
    }
    const parts = run.split(/(?<separator>[\s-]+)/u);
    const groups = parts.filter((_, index) => index % 2 === 0);
    let result = "";
    let removed = 0;
    for (const [index, group] of groups.entries()) {
      removed = Math.max(removed, index + cardLength(groups.slice(index)));
      if (index >= removed) {
        result += group + (parts[index * 2 + 1] ?? "");
      }
    }
    return result;
  });

const hasCard = (text: string) =>
  isCard(text.replaceAll(/[- ]/gu, "")) || removeCards(text) !== text;

const decodeOnce = (text: string) =>
  text.replaceAll("+", " ").replaceAll(escaped, (sequence) => {
    try {
      return decodeURIComponent(sequence);
    } catch {
      return sequence;
    }
  });
/** Find a card number behind URL encoding. Deeply nested encoding counts as sensitive. */
export const hidesCard = (text: string) => {
  let current = text;
  for (let round = 0; /[%+]/u.test(current); round += 1) {
    const decoded = decodeOnce(current);
    if (decoded === current) {
      return false;
    }
    const nested = round > 0 && current.includes("%");
    if (nested && (round >= maxDecodes || text.length > encodedLimit)) {
      return true;
    }
    if (hasCard(decoded)) {
      return true;
    }
    current = decoded;
  }
  return false;
};

/** Whether text holds no payment card or social security number. */
export const isSafeText = (given: string) => {
  const text = given.trim();
  return (
    given.length <= textLimit &&
    !hasCard(text) &&
    !hidesCard(text) &&
    !socialSecurity.test(text)
  );
};

const socialSecurityInText =
  /(?:^|\D)(?!000|666)\d{3}-?(?!00)\d{2}-?(?!0000)\d{4}(?=$|\D)/gu;
const word = /\w/u;
/** Whether longer text, such as a request body, contains such a number. */
export const hasSensitiveNumber = (text: string) =>
  removeCards(text) !== text ||
  [...text.matchAll(socialSecurityInText)].some(({ 0: found, index }) => {
    const before = /^\D/u.test(found) ? (found[0] ?? "") : "";
    // An identifier that happens to contain nine digits is not such a number.
    return !(word.test(before) && word.test(text[index + found.length] ?? ""));
  });
