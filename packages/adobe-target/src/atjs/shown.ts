import { isWord } from "./checks.js";
import type { OfferAction } from "./types.js";

const describe = ({ content, selector, type }: OfferAction) =>
  JSON.stringify([type, isWord(selector) ? selector : null, content]);

/**
 * Remember the changes on this page. A page load that repeats after a new grant
 * would otherwise insert the same elements a second time.
 */
export const createShown = () => {
  const known = new Set<string>();
  return {
    add: (action: OfferAction) => known.add(describe(action)),
    /** Find out whether an earlier grant has made a change already. */
    before() {
      const earlier = new Set(known);
      return (action: OfferAction) => earlier.has(describe(action));
    },
  };
};
export type Shown = ReturnType<typeof createShown>;
