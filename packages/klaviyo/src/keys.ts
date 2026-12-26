import type { Fields } from "@ownside/core/values";
import { isText } from "@ownside/core/values";

/** The identifiers other than email and phone that a form can collect. */
const formats = new Map([
  ["instagram_handle", /^@?(?=.*[a-z])[\w.]{1,30}$/iu],
  ["instagram_id", /^[\da-z]+$/iu],
]);
const longest = 255;

export interface Identifier extends Fields {
  identifier: string;
  type: string;
}

/** Take registered identifiers out of the profile fields. Invalid ones are dropped. */
export const splitIdentifiers = (fields: Fields, keys: readonly string[]) => {
  const properties = { ...fields };
  const identifiers: Identifier[] = [];
  for (const key of keys) {
    const value = properties[key];
    Reflect.deleteProperty(properties, key);
    if (!isText(value)) {
      continue;
    }
    const identifier = value.trim();
    const format = formats.get(key) ?? /./u;
    if (identifier.length <= longest && format.test(identifier)) {
      identifiers.push({ identifier, type: key });
    }
  }
  return { identifiers, properties };
};
