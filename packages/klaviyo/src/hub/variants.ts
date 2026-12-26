import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf, textOf } from "@ownside/core/values";

import type { Product, Variant } from "../recommendations/products.js";

export interface Choice {
  name: string;
  values: {
    color?: string | undefined;
    image?: string | undefined;
    name: string;
  }[];
}
/** What the merchant asks for besides the variant, such as an engraving. */
export interface Question {
  choices: string[];
  key: string;
  label: string;
  notes: [string, Value][];
  option: string;
}
type Chosen = Record<string, string>;

export const readChoices = ({ data }: Product): Choice[] =>
  listOf(data.options)
    .map(fieldsOf)
    .map(({ name, values }) => ({
      name: textOf(name) ?? "",
      values: listOf(values)
        .map(fieldsOf)
        .map((value) => ({
          color: textOf(value.colorHex) || undefined,
          image: textOf(value.swatchImageUrl) || undefined,
          name: textOf(value.name) ?? "",
        })),
    }));

/** The value of each option that makes up a variant. */
export const chosenOf = ({ data }: Variant): Chosen =>
  Object.fromEntries(
    listOf(data.selectedOptions)
      .map(fieldsOf)
      .map(({ name, value }) => [textOf(name) ?? "", textOf(value) ?? ""])
  );
const fits = (variant: Variant, wanted: Chosen) => {
  const own = chosenOf(variant);
  return Object.entries(wanted).every(([name, value]) => own[name] === value);
};

/** The variant that the visitor means when they choose another value. */
export const variantWith = (
  { variants }: Product,
  current: Variant,
  name: string,
  value: string
) => {
  const wanted = { ...chosenOf(current), [name]: value };
  const near = variants.filter((variant) => fits(variant, { [name]: value }));
  return (
    variants.find((variant) => fits(variant, wanted)) ??
    near.find(({ isAvailable }) => isAvailable) ??
    near[0]
  );
};

/** Whether a value can be bought together with the options before it. */
export const canChoose = (
  product: Product,
  choices: readonly Choice[],
  place: number,
  value: string,
  current: Variant
) => {
  const own = chosenOf(current);
  const wanted = Object.fromEntries([
    ...choices.slice(0, place).map(({ name }) => [name, own[name] ?? ""]),
    [choices[place]?.name ?? "", value],
  ]);
  return product.variants.some(
    (variant) => variant.isAvailable && fits(variant, wanted)
  );
};

const plain = (text: string | undefined) => (text ?? "").trim().toLowerCase();

export const listQuestions = (product: Product, fields: Value): Question[] => {
  const choices = readChoices(product);
  return listOf(fields)
    .map(fieldsOf)
    .flatMap((field) => {
      const option = choices.find(
        ({ name }) => plain(name) === plain(textOf(field.sourceOption))
      );
      return option && option.values.length > 0
        ? [
            {
              choices: option.values.map(({ name }) => name),
              key: textOf(field.propertyKey) ?? "",
              label: textOf(field.label) ?? "",
              notes: listOf(field.staticProperties)
                .map(fieldsOf)
                .map(({ key, value }): [string, Value] => [
                  textOf(key) ?? "",
                  value,
                ]),
              option: option.name,
            },
          ]
        : [];
    });
};

/** Choices that are sold out for the variant. */
export const soldOutChoices = (
  { variants }: Product,
  { choices, option }: Question,
  current: Variant
) =>
  new Set(
    choices.filter((choice) => {
      const wanted = { ...chosenOf(current), [option]: choice };
      const found = variants.find((variant) => fits(variant, wanted));
      return found && !found.isAvailable;
    })
  );

/** The answers as notes for the line of the cart. */
export const notesOf = (
  questions: readonly Question[],
  answers: Chosen
): Fields =>
  Object.fromEntries(
    questions.flatMap(({ key, notes }): [string, Value][] => [
      [key, answers[key] ?? ""],
      ...notes,
    ])
  );
/** Questions with one possible answer do not have to be asked. */
export const firstAnswers = (questions: readonly Question[]): Chosen =>
  Object.fromEntries(
    questions
      .filter(({ choices }) => choices.length === 1)
      .map(({ choices, key }) => [key, choices[0] ?? ""])
  );
