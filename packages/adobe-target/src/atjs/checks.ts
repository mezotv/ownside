const tagOf = <Item>(value: Item) =>
  Object.prototype.toString.call(value).slice(8, -1);

export const isWord = <Item>(value: Item): value is Extract<Item, string> =>
  tagOf(value) === "String";
/** Records, lists and elements have members of their own. */
export const isHolder = <Item>(value: Item): value is Extract<Item, object> =>
  Object(value) === value && !tagOf(value).endsWith("Function");
/** True for missing values, empty text, and records and lists without members. */
export const isEmpty = <Item>(value: Item) =>
  isWord(value) ? value.length === 0 : Object.keys(value ?? {}).length === 0;
/** Text with content. Target ignores numbers wherever it asks for text. */
export const isFilled = <Item>(value: Item): value is Extract<Item, string> =>
  isWord(value) && value.trim().length > 0;
export const isNode = <Item>(value: Item): value is Extract<Item, Element> =>
  value instanceof Element;
export const present = <Item>(value: Item): value is NonNullable<Item> =>
  value !== null && value !== undefined;
export const listIn = <Item>(value: Item[] | null | undefined): Item[] =>
  Array.isArray(value) ? value : [];

/** The number that names a selector in style IDs and telemetry. */
export const checksum = (text: string) => {
  let sum = 0;
  for (let index = 0; index < text.length; index += 1) {
    // oxlint-disable-next-line unicorn/prefer-code-point -- Target counts UTF-16 units.
    sum = Math.imul(Math.imul(sum, 31) + text.charCodeAt(index), 1);
  }
  return sum;
};

/** Target's own IDs have no dashes. */
export const createId = () => crypto.randomUUID().replaceAll("-", "");
