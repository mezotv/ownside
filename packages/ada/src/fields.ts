import {
  isFields,
  isFlag,
  isPresent,
  isText,
  listOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

const snake = (name: string) =>
  name.replaceAll(/[A-Z]/gu, (letter) => `_${letter.toLowerCase()}`);

/** Read a member that services write in camel case, snake case or capitals. */
export const read = (source: Fields | undefined, name: string): Value => {
  const under = snake(name);
  return [name, under, under.toUpperCase()]
    .map((key) => source?.[key])
    .find((value) => isPresent(value));
};
export const textIn = (source: Fields | undefined, name: string) => {
  const value = read(source, name);
  return isText(value) && value !== "" ? value : undefined;
};
export const flagIn = (source: Fields | undefined, name: string) => {
  const value = read(source, name);
  return isFlag(value) ? value : undefined;
};
export const fieldsIn = (source: Fields | undefined, name: string) => {
  const value = read(source, name);
  return isFields(value) ? value : undefined;
};
export const listIn = (source: Fields | undefined, name: string) =>
  listOf(read(source, name)).filter((value) => isText(value));

/** Answers arrive bare or inside a member. */
export const unwrap = (body: Value, name = "data"): Fields => {
  const fields = isFields(body) ? body : {};
  const inner = fields[name];
  return isFields(inner) ? inner : fields;
};
