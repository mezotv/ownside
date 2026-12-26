type Tree<Leaf> = Leaf | Tree<Leaf>[];
/** `undefined` means that a value is still missing, so the answer is open. */
type Answer = boolean | undefined;

const operators = {
  and: (answers: () => Generator<Answer>): Answer => {
    let open = false;
    for (const answer of answers()) {
      if (answer === false) {
        return false;
      }
      open ||= answer === undefined;
    }
    return open ? undefined : true;
  },
  not: (answers: () => Generator<Answer>): Answer => {
    const [answer, ...others] = answers();
    if (others.length) {
      return false;
    }
    return answer === undefined ? undefined : !answer;
  },
  or: (answers: () => Generator<Answer>): Answer => {
    let open = false;
    for (const answer of answers()) {
      if (answer === true) {
        return true;
      }
      open ||= answer === undefined;
    }
    return open ? undefined : false;
  },
};
type Operator = keyof typeof operators;
const operatorOf = (first: string | undefined): Operator | undefined =>
  first === "and" || first === "or" || first === "not" ? first : undefined;

/** Evaluate nested `and`, `or` and `not` lists. A bare list means `or`. */
export const evaluate = <Leaf>(
  tree: Tree<Leaf>,
  check: (leaf: Leaf) => Answer
): Answer => {
  if (!Array.isArray(tree)) {
    return check(tree);
  }
  const [first] = tree;
  const text = String(first);
  const operator = first === text ? operatorOf(text) : undefined;
  const members = operator ? tree.slice(1) : tree;
  if (operator === "not" && members.length !== 1) {
    return false;
  }
  // Later members must not run once the answer is known.
  return operators[operator ?? "or"](function* answers() {
    for (const member of members) {
      yield evaluate(member, check);
    }
  });
};

/** Compare a visitor's value with a condition. */
export const compareText = (
  expected: string | null | undefined,
  match: string | null | undefined,
  actual: string | number | boolean | null | undefined
) => {
  const known = actual !== null && actual !== undefined;
  const text = String(actual);
  const wanted = expected ?? undefined;
  switch (match || (wanted === undefined ? "exists" : "exact")) {
    case "exists": {
      return known;
    }
    case "exact": {
      return known && text === wanted;
    }
    case "substring": {
      return known && text.includes(String(expected));
    }
    case "regex": {
      try {
        // oxlint-disable-next-line require-unicode-regexp -- Existing patterns may be invalid in Unicode mode.
        return known && Boolean(wanted) && new RegExp(wanted ?? "").test(text);
      } catch {
        return false;
      }
    }
    case "range": {
      const [low, high] = (wanted ?? "").split(":").map(Number.parseFloat);
      // Attributes such as "12px" compare by their leading number.
      const [value = Number.NaN] = [text].map(Number.parseFloat);
      return value >= Number(low) && value <= Number(high);
    }
    default: {
      return false;
    }
  }
};
