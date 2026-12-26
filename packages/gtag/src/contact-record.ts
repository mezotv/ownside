import type { ContactKind, FoundContact } from "./contacts.js";
import type { GtagParameters } from "./values.js";

const contactNames = new Map<ContactKind, string>([
  ["em", "email"],
  ["pn", "phone_number"],
]);
const addressNames = new Map<ContactKind, string>([
  ["fn", "first_name"],
  ["ln", "last_name"],
  ["co", "country"],
  ["pc", "postal_code"],
]);

const recordOf = (
  contacts: readonly FoundContact[],
  names: ReadonlyMap<ContactKind, string>
) => {
  const values: Record<string, string> = {};
  const origins: Record<string, GtagParameters> = {};
  for (const { kind, reason, selector, tag, text } of contacts) {
    const name = names.get(kind);
    if (name) {
      values[name] = text;
      origins[name] = {
        location: tag,
        mode: "a",
        selector,
        ...(reason && { testReason: reason }),
      };
    }
  }
  return { ...values, _tag_metadata: origins } satisfies GtagParameters;
};

/** Contact details of the page in the form of `user_data`, with where they were. */
export const contactRecord = (contacts: readonly FoundContact[]) => {
  const hasAddress = contacts.some(({ kind }) => addressNames.has(kind));
  return {
    ...recordOf(contacts, contactNames),
    ...(hasAddress && { address: [recordOf(contacts, addressNames)] }),
    _tag_mode: "AUTO",
  } satisfies GtagParameters;
};
