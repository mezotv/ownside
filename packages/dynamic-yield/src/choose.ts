interface Weighted {
  weight?: number | null | undefined;
}
type Draw = () => number;

/** Pick members with an equal chance. */
export const pickEvenly = <Item>(items: Item[], count: number, draw: Draw) => {
  const left = [...items];
  const picked: Item[] = [];
  while (picked.length < count && left.length) {
    picked.push(...left.splice(Math.floor(draw() * left.length), 1));
  }
  return picked;
};

/** Pick one member by weight. */
export const pickWeighted = <Item extends Weighted>(
  items: Item[],
  draw: Draw
): Item | undefined => {
  let total = 0;
  for (const { weight } of items) {
    total += weight ?? 0;
  }
  if (total <= 0) {
    return items[Math.floor(draw() * items.length)];
  }
  const point = Math.floor(draw() * total);
  let end = 0;
  return items.find(({ weight }) => {
    end += weight ?? 0;
    return point < end;
  });
};

interface Node<Item> {
  item: Item | undefined;
  total: number;
  weight: number;
}
/** Order members at random, heavier ones first more often. Uses a weight tree. */
const orderByWeight = <Item extends Weighted>(
  items: Item[],
  count: number,
  draw: Draw
) => {
  const tree: Node<Item>[] = [
    { item: undefined, total: 0, weight: 0 },
    ...items.map((item) => ({
      item,
      total: item.weight ?? 0,
      weight: item.weight ?? 0,
    })),
  ];
  const at = (index: number) =>
    tree[index] ?? { item: undefined, total: 0, weight: 0 };
  for (let index = tree.length - 1; index > 1; index -= 1) {
    at(Math.floor(index / 2)).total += at(index).total;
  }
  return Array.from({ length: Math.min(count, items.length) }, () => {
    let point = at(1).total * draw();
    let index = 1;
    while (point > at(index).weight && index < tree.length) {
      point -= at(index).weight;
      index *= 2;
      if (point > at(index).total) {
        point -= at(index).total;
        index += 1;
      }
    }
    const { item, weight } = at(index);
    at(index).weight = 0;
    while (index > 0) {
      at(index).total -= weight;
      index = Math.floor(index / 2);
    }
    return item;
  }).filter((item) => item !== undefined);
};

/** Sizes up to which every combination is weighed instead of single members. */
const exactLimits = [40_000, 40_000, 256, 64, 32, 24, 20, 18, 18];
const combinations = <Item extends Weighted>(items: Item[], count: number) => {
  const found: { items: Item[]; weight: number }[] = [];
  const extend = (from: number, chosen: Item[], weight: number) => {
    if (chosen.length === count) {
      found.push({ items: chosen, weight });
      return;
    }
    const rest = items.length - (count - chosen.length) + 1;
    for (const [offset, item] of items.slice(from, rest).entries()) {
      extend(from + offset + 1, [...chosen, item], weight * (item.weight ?? 0));
    }
  };
  extend(0, [], 1);
  return found;
};
const pickSet = <Item extends Weighted>(
  items: Item[],
  count: number,
  draw: Draw
) => {
  const limit = exactLimits[Math.min(count, items.length - count)];
  if (limit === undefined || items.length > limit) {
    return orderByWeight(items, count, draw);
  }
  const sets = combinations(items, count);
  return sets.length ? (pickWeighted(sets, draw)?.items ?? []) : [];
};

/** Pick several members by weight. Members without weight only fill gaps. */
export const pickSeveral = <Item extends Weighted>(
  items: Item[],
  count: number,
  draw: Draw
) => {
  const weighted = items.filter(({ weight }) => weight && weight > 0);
  const spare = items.filter(({ weight }) => !weight || weight <= 0);
  const extra =
    spare.length && weighted.length < count
      ? pickEvenly(spare, count - weighted.length, draw)
      : [];
  const chosen = pickSet(weighted, count - extra.length, draw);
  const ordered = orderByWeight(chosen, chosen.length, draw);
  return ordered.length < count ? [...ordered, ...extra] : ordered;
};
