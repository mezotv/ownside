import type { Fields } from "@ownside/core/values";

/**
 * Give fields the order that Pendo writes them in. Pendo keeps a checksum of the metadata
 * text, so a visitor who moves from the original must get the same text.
 */
export const inOrder = <Item extends Fields>(names: string, fields: Item) => {
  const entries = Object.entries(fields);
  const known = names.split(" ");
  const rank = (name: string) =>
    known.includes(name) ? known.indexOf(name) : known.length;
  // SAFETY: The entries stay the same, only their order changes.
  return Object.fromEntries(
    entries.toSorted(([first], [second]) => rank(first) - rank(second))
  ) as Item;
};
