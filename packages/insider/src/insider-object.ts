import { fieldsOf, isFields, isText, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/** Describes the page, the visitor and the cart. Insider calls it the Insider object. */
export interface InsiderObject {
  basket?: Fields;
  custom?: Fields;
  listing?: Fields;
  page?: Fields;
  product?: Fields;
  transaction?: Fields;
  user?: Fields;
}
export type ObjectPart = keyof InsiderObject;

/**
 * The queue fills `Insider.insiderObject`. Older integrations set
 * `window.insider_object` themselves.
 */
export const createObjectReader = (read: {
  legacy: () => InsiderObject | undefined;
  queue: () => InsiderObject | undefined;
}) => {
  const current = () => read.queue() ?? read.legacy();
  const reader = {
    current,
    /** Read a value, or a fallback if the page left it out. */
    get(part: ObjectPart, name: string, fallback: Value = ""): Value {
      return reader.raw(part, name) || fallback;
    },
    get isLegacy() {
      return read.legacy() !== undefined;
    },
    get isQueue() {
      return read.queue() !== undefined;
    },
    part: (part: ObjectPart): Fields => fieldsOf(current()?.[part]),
    raw(part: ObjectPart, name: string): Value {
      return reader.part(part)[name];
    },
  };
  return reader;
};
export type ObjectReader = ReturnType<typeof createObjectReader>;

/** Line items hold the product directly or under `product`. */
export const productOf = (item: Value): Fields => {
  const line = fieldsOf(item);
  return isFields(line.product) ? { ...line, ...line.product } : line;
};
export const recordsOf = (value: Value): Fields[] =>
  listOf(value).filter((item) => isFields(item));
export const textsOf = (value: Value): string[] =>
  listOf(value).filter((item) => isText(item));
