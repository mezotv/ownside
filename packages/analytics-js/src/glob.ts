/** Read one character of a class. Undefined means that the pattern is malformed. */
const classMember = (pattern: string, index: number) => {
  const character = pattern[index];
  if (character === undefined || character === "-" || character === "]") {
    return;
  }
  const escaped = character === "\\";
  const value = escaped ? pattern[index + 1] : character;
  const end = index + (escaped ? 2 : 1);
  return value === undefined || end >= pattern.length
    ? undefined
    : { end, value };
};

type Matcher = (character: string) => boolean;
/** Read a bracket expression that starts at the given index. */
const characterClass = (pattern: string, start: number) => {
  let index = start + 1;
  const negated = pattern[index] === "^";
  if (negated) {
    index += 1;
  }
  const ranges: [first: string, last: string][] = [];
  while (pattern[index] !== "]" || !ranges.length) {
    const first = classMember(pattern, index);
    if (!first) {
      return;
    }
    index = first.end;
    let last = first.value;
    if (pattern[index] === "-") {
      const second = classMember(pattern, index + 1);
      if (!second) {
        return;
      }
      index = second.end;
      last = second.value;
    }
    ranges.push([first.value, last]);
  }
  // A range that runs backwards matches nothing.
  const matches: Matcher = (character) =>
    ranges.some(([low, high]) => low <= character && character <= high) !==
    negated;
  return { end: index + 1, matches };
};

const star = Symbol("any text");
/** Split a pattern into its parts. Undefined means that the pattern is malformed. */
const parse = (pattern: string) => {
  const parts: (Matcher | typeof star)[] = [];
  let index = 0;
  while (index < pattern.length) {
    const character = pattern.charAt(index);
    if (character === "[") {
      const group = characterClass(pattern, index);
      if (!group) {
        return;
      }
      parts.push(group.matches);
      index = group.end;
      continue;
    }
    if (character === "*") {
      parts.push(star);
    } else if (character === "?") {
      parts.push(() => true);
    } else {
      index += character === "\\" ? 1 : 0;
      const expected = pattern[index];
      if (expected === undefined) {
        return;
      }
      parts.push((actual) => actual === expected);
    }
    index += 1;
  }
  return parts;
};

/**
 * Match a whole text with *, ?, [a-z], [^a-z] and backslash escapes. A mismatch
 * only returns to the last star, so the work stays within text times pattern.
 */
export const matchesGlob = (text: string, pattern: string) => {
  const parts = parse(pattern);
  if (!parts) {
    return false;
  }
  let position = 0;
  let index = 0;
  let resume: { index: number; position: number } | undefined;
  while (position < text.length) {
    const part = parts[index];
    if (part === star) {
      index += 1;
      resume = { index, position };
    } else if (part?.(text.charAt(position))) {
      index += 1;
      position += 1;
    } else if (resume) {
      resume.position += 1;
      ({ index, position } = resume);
    } else {
      return false;
    }
  }
  return parts.slice(index).every((part) => part === star);
};
