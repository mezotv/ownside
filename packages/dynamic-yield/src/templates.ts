import { fieldsOf, isFields, isNumber, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

const tag = /\$\{(?<sign>[#^/&!]?)\s*(?<name>[^}]*?)\s*\}/gu;

const lookUp = (name: string, views: Fields[]): Value => {
  const [first = "", ...rest] = name.split(".");
  if (name === ".") {
    return views.at(-1)?.["."];
  }
  const view = views.findLast((item) => Object.hasOwn(item, first));
  let value: Value = view?.[first];
  for (const part of rest) {
    value = fieldsOf(value)[part];
  }
  return value;
};
const show = (value: Value) =>
  value === undefined || value === null ? "" : String(value);
const asView = (value: Value): Fields =>
  isFields(value) ? value : { ".": value };

/** Where a section that starts at a position ends. */
const endOf = (template: string, name: string, from: number) => {
  let depth = 1;
  for (const match of template.slice(from).matchAll(tag)) {
    if (match.groups?.name === name) {
      const { sign } = match.groups;
      if (sign === "#" || sign === "^") {
        depth += 1;
      } else if (sign === "/") {
        depth -= 1;
      }
      if (depth === 0) {
        return {
          after: from + match.index + match[0].length,
          inner: from + match.index,
        };
      }
    }
  }
  return { after: template.length, inner: template.length };
};

/**
 * Fill in `${name}` and repeat `${#List}...${/List}` for every item of a list.
 * `each` may add text in front of every item.
 */
export const fillTemplate = (
  template: string,
  view: Fields,
  each: (item: Fields) => string = () => ""
) => {
  const render = (text: string, views: Fields[]): string => {
    let output = "";
    let position = 0;
    for (const match of text.matchAll(tag)) {
      if (match.index < position) {
        continue;
      }
      output += text.slice(position, match.index);
      position = match.index + match[0].length;
      const { name = "", sign = "" } = match.groups ?? {};
      if (sign === "#" || sign === "^") {
        const { after, inner } = endOf(text, name, position);
        const body = text.slice(position, inner);
        const value = lookUp(name, views);
        const items = Array.isArray(value) ? value : undefined;
        if (sign === "^") {
          output += !value || items?.length === 0 ? render(body, views) : "";
        } else if (items) {
          output += items
            .map(
              (item) =>
                each(asView(item)) + render(body, [...views, asView(item)])
            )
            .join("");
        } else if (value) {
          output += render(
            body,
            isFields(value) || isText(value) || isNumber(value)
              ? [...views, asView(value)]
              : views
          );
        }
        position = after;
      } else if (sign === "" || sign === "&") {
        output += show(lookUp(name, views));
      }
    }
    return output + text.slice(position);
  };
  return render(template, [view]);
};
