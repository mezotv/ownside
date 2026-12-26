/** Compare a text of the page with the condition of a rule. */
export const matchesText = (
  text: string,
  operator: string,
  expected: string
) => {
  const isEmpty = text.trim() === "";
  switch (operator) {
    case "is": {
      return text === expected;
    }
    case "isNot": {
      return text !== expected;
    }
    case "isEmpty": {
      return isEmpty;
    }
    case "isNotEmpty": {
      return !isEmpty;
    }
    case "startsWith": {
      return text.startsWith(expected);
    }
    case "notStartsWith": {
      return isEmpty || !text.startsWith(expected);
    }
    case "endsWith": {
      return text.endsWith(expected);
    }
    case "notEndsWith": {
      return isEmpty || !text.endsWith(expected);
    }
    case "contains": {
      return text.includes(expected);
    }
    case "notContains": {
      return isEmpty || !text.includes(expected);
    }
    default: {
      return false;
    }
  }
};
