const limits = { length: 256, repeats: 8, row: 3 };
/** The parts of an expression: escapes, classes, groups, choices, counts and characters. */
const parts =
  /\\.|\[(?:\\.|[^\]\\])*\]|\((?:\?(?:[:=!]|<[=!]|<\w+>))?|\)|\||(?:[*+?]|\{\d+(?:,\d*)?\})\??|./gsu;
const counted = /^\{(?<least>\d+)(?<open>,(?<most>\d*))?\}/u;

interface Count {
  isVariable: boolean;
  most: number;
}
const countOf = (part = ""): Count | undefined => {
  if (part.startsWith("?")) {
    return { isVariable: true, most: 1 };
  }
  if (/^[*+]/u.test(part)) {
    return { isVariable: true, most: Number.POSITIVE_INFINITY };
  }
  const { least, most, open } = counted.exec(part)?.groups ?? {};
  if (least === undefined) {
    return;
  }
  const highest =
    open === undefined
      ? Number(least)
      : Number(most) || Number.POSITIVE_INFINITY;
  return { isVariable: highest !== Number(least), most: highest };
};

/** What a group holds, together with the groups in it. */
interface Group {
  hasChoice: boolean;
  hasGroup: boolean;
  hasRepeat: boolean;
  /** A repeat without a fixed number of times. */
  hasOpenRepeat: boolean;
  variables: number;
}
const emptyGroup = (): Group => ({
  hasChoice: false,
  hasGroup: false,
  hasOpenRepeat: false,
  hasRepeat: false,
  variables: 0,
});
const addCount = (group: Group, { isVariable, most }: Count) => {
  group.variables += Number(isVariable);
  group.hasRepeat ||= most > 1;
  group.hasOpenRepeat ||= most > 1 && isVariable;
};
const addGroup = (group: Group, inner: Group) => {
  group.variables += inner.variables;
  group.hasChoice ||= inner.hasChoice;
  group.hasRepeat ||= inner.hasRepeat;
  group.hasOpenRepeat ||= inner.hasOpenRepeat;
};
/** Only a plain group that repeats a fixed number of times may vary inside. */
const isRisky = (group: Group, { isVariable, most }: Count) => {
  const isPlain =
    !isVariable && !group.hasRepeat && !group.hasChoice && !group.hasGroup;
  return most > 1 && (group.hasChoice || (group.variables > 0 && !isPlain));
};

/** How many varying parts a repeated group adds. */
const copiesOf = ({ variables }: Group, count: Count | undefined) =>
  count && count.most > 1 && variables > 0 ? (count.most - 1) * variables : 0;

/**
 * Whether an expression could try too many ways to match. It refuses what Ada refuses, and
 * also open repeats that follow each other directly, such as `a*a*a*`.
 */
const canBlock = (pattern: string) => {
  const outer = emptyGroup();
  const groups = [outer];
  let copies = 0;
  let row = 0;
  const found = pattern.match(parts) ?? [];
  for (const [index, part] of found.entries()) {
    const group = groups.at(-1) ?? outer;
    const count = countOf(found[index + 1]);
    if (part.startsWith("(")) {
      group.hasGroup = true;
      groups.push(emptyGroup());
    } else if (part === "|") {
      group.hasChoice = true;
      row = 0;
    } else if (part === ")" && groups.length > 1) {
      groups.pop();
      if (count && isRisky(group, count)) {
        return true;
      }
      copies += copiesOf(group, count);
      addGroup(groups.at(-1) ?? outer, group);
    } else {
      const own = countOf(part);
      if (own) {
        addCount(group, own);
        row = own.isVariable && own.most > 1 ? row + 1 : row;
      } else if (!count) {
        row = 0;
      }
    }
    if (row >= limits.row) {
      return true;
    }
  }
  return (
    copies > 0 &&
    (outer.variables + copies > limits.repeats ||
      outer.hasOpenRepeat ||
      outer.hasChoice)
  );
};

/** Compile an expression of the account. An invalid one gives nothing. */
export const compile = (pattern: string, flags = "") => {
  try {
    // Accounts write their expressions without the unicode flag.
    return new RegExp(pattern, flags);
  } catch {
    // An invalid pattern matches nothing.
  }
};

/** Compile an expression of the account, unless it could block the page. */
export const safeExpression = (pattern: string) =>
  pattern === "" || pattern.length > limits.length || canBlock(pattern)
    ? undefined
    : compile(pattern);
