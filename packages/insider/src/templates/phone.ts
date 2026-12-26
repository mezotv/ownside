/** How the forms read phone numbers. A phone number library can replace it. */
export interface PhoneNumbers {
  /** A number that shows visitors of a country what to enter. */
  example?: (country: string) => string;
  /** Write a number with its country calling code, for example "+14155550123". */
  format: (text: string, callingCode: string, country: string) => string;
  isValid: (
    text: string,
    country: string,
    callingCode: string | undefined
  ) => boolean;
}

const digitsOf = (text: string) => text.replaceAll(/\D/gu, "");
/** Numbers of these countries keep a zero at the start: Italy and San Marino. */
const keepsZero = new Set(["39", "378"]);
/** The shortest and longest numbers of the international numbering plan. */
const shortest = 7;
const longest = 15;

const format = (text: string, callingCode: string) => {
  const digits = digitsOf(text);
  const code = digitsOf(callingCode);
  if (/^\s*\+/u.test(text)) {
    return `+${digits}`;
  }
  if (code && digits.startsWith(`00${code}`)) {
    return `+${digits.slice(2)}`;
  }
  const number = keepsZero.has(code) ? digits : digits.replace(/^0+/u, "");
  return `+${code}${number}`;
};
/** Checks the length only. It does not know the numbering plans of countries. */
export const basicPhoneNumbers: PhoneNumbers = {
  format,
  isValid(text, _country, callingCode = "") {
    const { length } = digitsOf(format(text, callingCode));
    return (
      /^[\d\s()+./-]+$/u.test(text) && length >= shortest && length <= longest
    );
  },
};
