import { isPresent } from "@ownside/core/values";

/** Selectors that HubSpot's event tool may write but browsers do not know. */
const extension =
  /:(?<name>contains|even|eq|first|gt|last|lt|odd)(?![\w-])(?:\((?<value>"[^"]*"|'[^']*'|[^)]*)\))?/u;

const bare = (value: string) =>
  value.replace(/^(?<quote>["'])(?<text>.*)\k<quote>$/su, "$<text>");
const filter = (items: Element[], name: string, value: string) => {
  const position = Math.trunc(Number(value));
  const from = position < 0 ? position + items.length : position;
  switch (name) {
    case "contains": {
      return items.filter((item) => item.textContent.includes(bare(value)));
    }
    case "eq": {
      return [items[from]].filter(isPresent);
    }
    case "even": {
      return items.filter((_, index) => index % 2 === 0);
    }
    case "first": {
      return items.slice(0, 1);
    }
    case "gt": {
      return items.slice(from + 1);
    }
    case "last": {
      return items.slice(-1);
    }
    case "lt": {
      return items.slice(0, from);
    }
    default: {
      return items.filter((_, index) => index % 2 === 1);
    }
  }
};
const query = (root: ParentNode, selector: string) => {
  try {
    return [...root.querySelectorAll(selector)];
  } catch {
    // The event tool may leave out the quotes around the value of an attribute.
    const quoted = selector.replaceAll(
      /(?<start>\[[\w-]+[!$*^|~]?=)(?<value>[^"'\]][^\]]*)\]/gu,
      "$<start>'$<value>']"
    );
    return [...root.querySelectorAll(quoted)];
  }
};
const search = (selector: string): Element[] => {
  const found = extension.exec(selector);
  if (!found) {
    return query(document, selector);
  }
  const { name = "", value = "" } = found.groups ?? {};
  const before = selector.slice(0, found.index).trim();
  const complete = /[\s+>~]$|^$/u.test(before) ? `${before} *` : before;
  const matched = filter(search(complete), name, value);
  const rest = selector.slice(found.index + found[0].length);
  if (!rest.trim()) {
    return matched;
  }
  return /^[\s+>~]/u.test(rest)
    ? [...new Set(matched.flatMap((item) => query(item, `:scope${rest}`)))]
    : matched.filter((item) => item.matches(rest));
};

/** Find elements by a selector of HubSpot's event tool. */
export const findElements = (selector: string) => {
  try {
    return query(document, selector);
  } catch {
    // A comma inside brackets or quotes does not separate selectors.
    const parts =
      selector.match(/(?:"[^"]*"|'[^']*'|\([^)]*\)|\[[^\]]*\]|[^,])+/gu) ?? [];
    return [...new Set(parts.flatMap((part) => search(part.trim())))];
  }
};
