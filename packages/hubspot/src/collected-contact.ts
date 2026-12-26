import type { CollectedField } from "./collected-scan.js";

export type ContactName = "email" | "firstName" | "lastName" | "phone";
/** The answers that describe a person. Text inside a longer answer has no field. */
export type ContactFields = Partial<
  Record<ContactName, CollectedField | "text">
>;

interface Hints {
  /** The label contains one of these. */
  contains: string[];
  /** The attribute with which a site marks the field. */
  mark: string;
  /** The label is one of these. */
  labels?: string[];
  names: string[];
}
const people = {
  firstName: {
    contains: ["first name", "your name", "full name", "your full name"],
    labels: ["name", "first"],
    mark: "data-leadin-fname",
    names: [
      "fname",
      "name",
      "firstname",
      "first-name",
      "first_name",
      "full_name",
      "yourname",
      "your-name",
    ],
  },
  lastName: {
    contains: ["last name", "surname", "your last name", "family name"],
    labels: ["last"],
    mark: "data-leadin-lname",
    names: ["lname", "lastname", "last-name", "last_name"],
  },
} satisfies Record<string, Hints>;
const phoneHints: Hints = {
  contains: ["telephone", "phone", "your number", "contact number"],
  mark: "data-leadin-telephone",
  names: [
    "tel",
    "tele",
    "phone",
    "telephone",
    "your-phone",
    "phone-number",
    "phonenumber",
  ],
};
const strictEmail =
  /^(?:(?:[^\s"(),.:;<>@[\\\]]+(?:\.[^\s"(),.:;<>@[\\\]]+)*)|(?:".+"))@(?:[^\s"(),.:;<>@[\\\]]+\.)+[^\s"(),.:;<>@[\\\]]{2,}$/iu;
const looseEmail = /(?<![^\s@])[^\s@]+@[^\s@]+\.[^\s@]+/u;
const emailInText = /(?<![\w.-])[\w.-]+@[\w.-][\w-]*\.[\w.-]+[a-z\d]/iu;

const isMarked = ({ attributes }: CollectedField, mark: string) =>
  attributes[mark] !== undefined && Number(attributes[mark]) > -1;
const hasLabelWith = ({ label }: CollectedField, texts: string[]) =>
  texts.some((text) => label.toLowerCase().includes(text));
const isNamed = ({ name }: CollectedField, names: string[]) => {
  const whole = name.toLowerCase();
  const inner = /\[(?<inner>.*)\]/u.exec(whole)?.groups?.inner;
  return names.some((text) => text === whole || text === inner);
};

const findEmail = (fields: CollectedField[]) => {
  const exact = fields.filter(({ value }) => strictEmail.test(value));
  if (exact.length === 0) {
    const text = fields.find(({ value }) => looseEmail.test(value));
    return text && emailInText.test(text.value) ? "text" : undefined;
  }
  return (
    exact.find((field) => isMarked(field, "data-leadin-email")) ??
    exact.find(
      (field) =>
        field.label.toLowerCase() === "email" ||
        hasLabelWith(field, ["your email"])
    ) ??
    exact[0]
  );
};
const findPerson = (fields: CollectedField[], hints: Required<Hints>) =>
  fields.find((field) => isMarked(field, hints.mark)) ??
  fields.find((field) => isNamed(field, hints.names)) ??
  fields.find((field) => hasLabelWith(field, hints.contains)) ??
  fields.find(({ label }) => hints.labels.includes(label.toLowerCase()));
const findPhone = (fields: CollectedField[]) => {
  const numbers = fields.filter(({ value }) => {
    const digits = value.replaceAll(/[ ()+.x-]/gu, "");
    return digits.length > 5 && !Number.isNaN(Number(digits));
  });
  return (
    fields.find(({ attributes }) => attributes[phoneHints.mark]) ??
    numbers.find(({ type }) => type === "tel") ??
    numbers.find((field) => isNamed(field, phoneHints.names)) ??
    numbers.find((field) => hasLabelWith(field, phoneHints.contains))
  );
};

/** Find the person among the answers. Without an email address there is none. */
export const findContact = (
  fields: CollectedField[]
): ContactFields | undefined => {
  const email = findEmail(fields);
  if (!email) {
    return undefined;
  }
  const firstName = findPerson(fields, people.firstName);
  const lastName = findPerson(fields, people.lastName);
  const phone = findPhone(fields);
  return {
    email,
    ...(firstName && { firstName }),
    ...(lastName && { lastName }),
    ...(phone && { phone }),
  };
};
