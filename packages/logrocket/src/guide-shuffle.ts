/** A random number that decides nothing that needs protection. */
export const randomBetween = (from: number, to: number) =>
  from + Math.random() * (to - from);

/** Put a list in random order, each order with the same chance. */
export const shuffle = <Entry>(entries: readonly Entry[]) =>
  entries
    .map((entry) => ({ entry, rank: Math.random() }))
    .toSorted((left, right) => left.rank - right.rank)
    .map(({ entry }) => entry);
