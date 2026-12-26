import type { LeadEmail } from "./known-forms.js";
import { isPrefixed, plainName } from "./names.js";

/** Whether two names mean one property, written with and without its object. */
const isVariant = (left: string, right: string) =>
  left === right ||
  (isPrefixed(left) !== isPrefixed(right) &&
    plainName(left) === plainName(right));

const variantsOf = (name: string, all: string[]) =>
  all.filter((other) => isVariant(name, other));

/**
 * Whether a form asks for the address that the catalog expects. Names with an
 * object prefix count only if exactly one field can be meant.
 */
export const asksForLead = (names: string[], lead: LeadEmail) => {
  const keys = lead.aliasKeys ?? lead.names;
  const hasAliases = lead.aliasKeys !== undefined;
  const find = (name: string) => {
    if (names.includes(name)) {
      return name;
    }
    const found = hasAliases ? variantsOf(name, names) : [];
    const [only] = found;
    const isUnique =
      only !== undefined &&
      found.length === 1 &&
      (keys.includes(only)
        ? only === name
        : new Set(variantsOf(only, keys)).size === 1);
    if (isUnique) {
      return only;
    }
    return found.length > 0 ? null : undefined;
  };
  const isAsked = (name: string, main: string | undefined) => {
    const found = find(name);
    if (!found) {
      return false;
    }
    if (!hasAliases || found === main) {
      return true;
    }
    return (
      main !== undefined &&
      isVariant(main, found) &&
      (isPrefixed(main) ||
        !keys.some((key) => key !== main && isVariant(main, key)))
    );
  };
  const hasAny = (list: string[]) => list.some((name) => isAsked(name, name));
  const main = lead.names.find(isPrefixed) ?? lead.names[0];
  const isMissing = lead.names.every((name) => find(name) === undefined);
  const isFound =
    lead.names.some((name) => isAsked(name, main)) ||
    (isMissing && lead.caseVariants.some((name) => names.includes(name)));
  if (isFound && (!lead.corroborating || hasAny(lead.corroborating))) {
    return true;
  }
  return (
    lead.recovery !== undefined &&
    isMissing &&
    hasAny(lead.recovery.names) &&
    hasAny(lead.recovery.corroborating)
  );
};
