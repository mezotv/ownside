import type { Fields, Value } from "@ownside/core/values";
import { textOf } from "@ownside/core/values";

const day = String.raw`(?:0[1-9]|[12]\d|3[01])`;
const month = "(?:0[1-9]|1[0-2])";
const year = String.raw`(?:19|20)\d\d`;
const dateOf = (...parts: string[]) => new RegExp(`^${parts.join("")}$`, "u");
const usualDate = dateOf(month, "/", day, "/", year);
const dates = new Map([
  ["MM-DD-YYYY", dateOf(month, "-", day, "-", year)],
  ["DD-MM-YYYY", dateOf(day, "-", month, "-", year)],
  ["MM/DD/YYYY", usualDate],
  ["DD/MM/YYYY", dateOf(day, "/", month, "/", year)],
  ["YYYY-MM-DD", dateOf(year, "-", month, "-", day)],
]);
const phone = /^(?:\+\d{1,2}\s?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}$/u;
const url =
  /^https?:\/\/(?:www\.)?[-\w@:%.+~#=]{1,256}\.[a-z\d()]{1,6}\b[-\w()@:%+.~#?&/=]*$/iu;
const localPart =
  /^(?:[^<>()[\]\\.,;:\s@"]+(?:\.[^<>()[\]\\.,;:\s@"]+)*|".+")$/u;
const hostPart =
  /^(?:\[\d{1,3}(?:\.\d{1,3}){3}\]|(?:[-a-z\d]+\.)+[a-z]{2,})$/iu;

const limit = (value: Value) =>
  value === undefined || value === null || value === ""
    ? undefined
    : Number(value);
const isBetween = (value: number, { max, min }: Fields) => {
  const least = limit(min);
  const most = limit(max);
  return (
    !(least !== undefined && value < least) &&
    !(most !== undefined && value > most)
  );
};
const isEmail = (value: string) => {
  const cut = value.lastIndexOf("@");
  return (
    cut > 0 &&
    localPart.test(value.slice(0, cut)) &&
    hostPart.test(value.slice(cut + 1))
  );
};
const isNumeric = (value: string, options: Fields) => {
  const number = Number(value);
  return (
    value !== "" &&
    !Number.isNaN(number) &&
    isBetween(number, options) &&
    (Boolean(options.allowDecimal) || number % 1 === 0)
  );
};
/** Check a value with one of the rules of Pendo. Undefined means an unknown rule. */
export const validates = (
  type: string,
  value: string,
  options: Fields
): boolean | undefined => {
  switch (type) {
    case "characterLength": {
      return isBetween(value.length, options);
    }
    case "date": {
      return (dates.get(textOf(options.format) ?? "") ?? usualDate).test(value);
    }
    case "email": {
      return isEmail(value);
    }
    case "number": {
      return isNumeric(value, options);
    }
    case "phone": {
      return phone.test(value);
    }
    case "url": {
      return url.test(value);
    }
    default: {
      return undefined;
    }
  }
};
