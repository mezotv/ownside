import type { Member } from "./tracker-types.js";
import type { Visitor } from "./visitor-types.js";

/** Code that a page or a container supplies. The caller names the parameters. */
export type Procedure = (...args: never[]) => void;
/** Everything that a page, a container or an event can hold. */
export type Item =
  | Member
  | Visitor
  | Node
  | Event
  | Window
  | Storage
  | Procedure
  | readonly Item[]
  | Items;
export interface Items {
  [name: string]: Item;
}

const tagOf = (value: Item) =>
  Object.prototype.toString.call(value).slice(8, -1);
export const isWord = (value: Item): value is string =>
  tagOf(value) === "String";
export const isAmount = (value: Item): value is number =>
  tagOf(value) === "Number" && Number.isFinite(value);
export const isList = (value: Item): value is Item[] => Array.isArray(value);
/** A plain record. Elements, events and other instances do not qualify. */
export const isItems = (value: Item): value is Items =>
  tagOf(value) === "Object";
/** Every value that can have members, except functions. */
export const isThing = (value: Item): value is Items =>
  Object(value) === value && !tagOf(value).endsWith("Function");
export const isProcedure = (value: Item): value is Procedure =>
  tagOf(value).endsWith("Function");
export const isWaiting = (
  value: Item | PromiseLike<Item> | Promise<void>
): value is PromiseLike<Item> =>
  // SAFETY: A promise is only asked for its `then` member here.
  isThing(value as Item) && isProcedure((value as Items).then);

export const itemsOf = (value: Item): Items => (isItems(value) ? value : {});
export const itemList = (value: Item): Item[] => (isList(value) ? value : []);
export const wordOf = (value: Item, fallback = "") =>
  isWord(value) ? value : fallback;
/** Text such as "500" from a form gives its number. Other values stay the same. */
export const amountOf = (value: Item) =>
  isWord(value) ? Number(value) : value;
export const numberIn = (value: Item, fallback = 0) => {
  const amount = amountOf(value);
  return isAmount(amount) ? amount : fallback;
};

/** Read a member of any value. Text and numbers have members too. */
export const memberOf = (value: Item, name: string): Item => {
  if (value === null || value === undefined) {
    return;
  }
  // SAFETY: JavaScript gives undefined for members that a value does not have.
  return (value as Items)[name];
};
/** Follow names such as "digitalData.page.name". */
export const memberAt = (value: Item, path: string): Item => {
  let current = value;
  for (const name of path.split(".")) {
    current = memberOf(current, name);
  }
  return current;
};
/** Copy a record so that JSON can carry it. */
export const describe = (value: Item) => {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
};
