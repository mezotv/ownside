import type { CollectedField } from "./collected-scan.js";

const format = /[dmy]+[-\s/.]?[dm]+[-\s/.]?[dmy]+/iu;
const digits = /^\d{2,4}[-\s./]?\d{2}[-\s./]?\d{2,4}/u;
const formatAttribute = "data-hs-cf-date-format";

const formatOf = ({ attributes, label, type }: CollectedField) => {
  const own = attributes[formatAttribute];
  if (own) {
    return own.trim();
  }
  if (type !== "text") {
    return;
  }
  const { placeholder = "" } = attributes;
  const [found] =
    format.exec((format.test(placeholder) ? placeholder : label).trim()) ?? [];
  return found?.toUpperCase();
};

/** Write a date as year-month-day when the form shows which format it expects. */
export const withStandardDate = (field: CollectedField): CollectedField => {
  const value = field.value.trim();
  const isBuiltIn = field.type === "date" || field.type === "datetime-local";
  const wanted = field.value && !isBuiltIn ? formatOf(field) : undefined;
  if (!wanted || !digits.test(value) || /[^-\d\s./]/u.test(value)) {
    return field;
  }
  const part = (pattern: RegExp, length?: number) => {
    const match = pattern.exec(wanted);
    return match
      ? value.slice(match.index, match.index + (length ?? match[0].length))
      : "";
  };
  const year = part(/y{2,4}/iu);
  const month = part(/mm/iu, 2);
  const day = part(/dd/iu, 2);
  const date = `${year}-${month}-${day}`;
  return year && month && day && !Number.isNaN(Date.parse(date))
    ? { ...field, value: date }
    : field;
};
