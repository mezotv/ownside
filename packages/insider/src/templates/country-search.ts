/** The number of edits that turn one text into the other. */
const distanceOf = (first: string, second: string) => {
  let previous = Array.from({ length: first.length + 1 }, (_, index) => index);
  for (const [row, letter] of [...second].entries()) {
    const current = [row + 1];
    for (const [column, other] of [...first].entries()) {
      const above = previous[column + 1] ?? 0;
      const diagonal = previous[column] ?? 0;
      const left = current[column] ?? 0;
      current.push(
        letter === other ? diagonal : Math.min(diagonal, left, above) + 1
      );
    }
    previous = current;
  }
  return previous.at(-1) ?? 0;
};
const scoreOf = (search: string, name: string) => {
  const wanted = search.toLowerCase();
  const known = name.toLowerCase();
  if (known === wanted) {
    return 1;
  }
  if (known.startsWith(wanted)) {
    return 0.9;
  }
  if (known.includes(wanted)) {
    return 0.7;
  }
  const longest = Math.max(wanted.length, known.length);
  const likeness = 1 - distanceOf(wanted, known) / longest;
  return likeness > 0.6 ? likeness / 2 : 0;
};
/** The name that fits best. Earlier names win if two fit equally well. */
const bestOf = (search: string, names: string[]) => {
  let best = { name: "", score: 0 };
  for (const name of names) {
    const score = scoreOf(search, name);
    if (score > best.score) {
      best = { name, score };
    }
  }
  return best.score > 0 ? best.name : undefined;
};

/** Find a country by what the visitor types. Returns -1 if none fits. */
export const findCountry = (names: string[], search: string, from: number) => {
  const order = [...names.slice(from), ...names.slice(0, from)];
  const [letter = ""] = search;
  const isRepeated = [...search].every((other) => other === letter);
  const found =
    bestOf(search, order) ?? (isRepeated ? bestOf(letter, order) : undefined);
  return found === undefined ? -1 : names.indexOf(found);
};
