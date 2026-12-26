import { isFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

/** Names that messages carry in a shorter form. */
const short = new Map([
  ["createdAt", "d"],
  ["customUserId", "cu"],
  ["endpointKey", "k"],
  ["hash", "h"],
  ["masterId", "m"],
  ["meta", "m"],
  ["pageId", "p"],
  ["payload", "py"],
  ["siteId", "s"],
  ["type", "t"],
  ["uid", "u"],
]);

/** Shorten the names of a message. The members of `meta` keep their names. */
export const shorten = (item: Fields): Fields =>
  Object.fromEntries(
    Object.entries(item).map(([name, value]) => {
      const key = short.get(name);
      if (key === undefined) {
        return [name, value];
      }
      return [key, isFields(value) && name !== "meta" ? shorten(value) : value];
    })
  );

export const byteSize = (text: string) => new TextEncoder().encode(text).length;
