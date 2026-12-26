import { memberOf } from "@ownside/core/forms";

import {
  findAll,
  isMatch,
  parentElementOf,
  parentNodeOf,
  rootOf,
  tagOf,
} from "./elements.js";
import { hostOf } from "./locate.js";

const longest = 100;
const ownNumber = /\d{2,}/u;
const generatedId = /ember\d/u;
const generatedClass =
  /\d{2,}|appcues|ng-.|GCP|sc-.|^\s+$|^(?:sm|md|lg|xl|2xl):|\[.*\]/u;
const generatedValue = /\d{2,}|appcues|ember\d|\{|^\s*data\\?:/iu;
const usableName = /^[a-z_:][\w:-]*$/iu;
const skippedNames = new Set([
  "class",
  "data-react-checksum",
  "data-reactid",
  "style",
]);
const preferred = ["id", "class", "href", "src"];

const escaped = (value: string) =>
  value
    .replaceAll(/["'`\\/:?&!#$%^()[\]{|}*+;,.<=>@~]/gu, String.raw`\$&`)
    .replaceAll("\n", "");
const isUsable = (name: string, value: string) => {
  if (value === "" || value.length > longest) {
    return false;
  }
  if (name === "id") {
    return !ownNumber.test(value) && !generatedId.test(value);
  }
  if (name === "class") {
    return !generatedClass.test(value);
  }
  return (
    usableName.test(name) &&
    !name.includes("ng-") &&
    !skippedNames.has(name) &&
    !generatedValue.test(value)
  );
};
/** Appcues puts another attribute before a preferred one that it follows. */
const byPreference = (one: Attr, two: Attr) => {
  const first = preferred.indexOf(one.name);
  const second = preferred.indexOf(two.name);
  if (second === -1) {
    return first === -1 ? 0 : -1;
  }
  return first - second;
};
/** The first attribute that looks like a person wrote it, as a selector. */
const byAttribute = (element: Element) => {
  const found = [...memberOf(element, "attributes")]
    .toSorted(byPreference)
    .map(({ name, value }) => ({ name, value: escaped(value) }))
    .find(({ name, value }) => isUsable(name, value));
  if (!found) {
    return;
  }
  const { name, value } = found;
  if (!/\b\d/u.test(value)) {
    if (name === "id") {
      return `#${value}`;
    }
    if (name === "class") {
      return `.${value.trim().replaceAll(/\s+/gu, ".")}`;
    }
  }
  return `[${name}="${value}"]`;
};
const isOnly = (root: ParentNode, selector: string) =>
  findAll(root, selector).length === 1;

/** Name each level until one of them is the only one of its kind under the root. */
const levels = (element: Element, root: ParentNode) => {
  const steps: string[] = [];
  let item = element;
  while (item !== root) {
    const parent = parentNodeOf(item);
    const attribute = byAttribute(item);
    const tag = tagOf(item);
    const unique = [attribute, tag].find(
      (choice) => choice !== undefined && isOnly(root, choice)
    );
    if (unique) {
      return [unique, ...steps];
    }
    if (!parent || !("children" in parent)) {
      break;
    }
    // SAFETY: Of the nodes, only elements, documents and fragments have children.
    const holder = parent as ParentNode;
    const siblings = [...memberOf(holder, "children")];
    const isOnlyTag =
      siblings.length > 0 && isOnly(holder, `${CSS.escape(tag)}`);
    const local = [attribute, isOnlyTag ? tag : undefined].find(
      (choice) => choice !== undefined && isOnly(holder, choice)
    );
    steps.unshift(
      local ?? `>${attribute ?? tag}:nth-child(${siblings.indexOf(item) + 1})`
    );
    if (!("getAttribute" in holder)) {
      break;
    }
    // SAFETY: Of these nodes, only elements have attributes.
    item = holder as Element;
  }
  return [byAttribute(item) ?? tagOf(item), ...steps];
};

/** A form stands for its fields and a list for its options, as in Appcues' script. */
const meantBy = (element: Element) => {
  if (isMatch(element, "form, select")) {
    // SAFETY: Both elements hold a list of their parts.
    const parts = [...(element as HTMLFormElement | HTMLSelectElement)];
    return parts.length > 0 ? parts : [element];
  }
  return [element];
};
const selects = (selector: string, elements: Element[]) => {
  try {
    const found = new Set(document.querySelectorAll(selector));
    return (
      found.size === elements.length &&
      elements.every((item) => found.has(item))
    );
  } catch {
    return false;
  }
};
/** One step of a path between the steps before and after it. */
interface Place {
  after: string;
  before: string;
  elements: Element[];
}
const joined = ({ after, before }: Place, step: string) =>
  [before, step, after].filter(Boolean).join(" ");
const tagInstead = (step: string, place: Place, narrowed: string) => {
  const around = [...document.querySelectorAll(narrowed)].find((item) =>
    place.elements.some((element) => item.contains(element))
  );
  const tag = around && tagOf(around);
  return tag && selects(joined(place, tag), place.elements) ? tag : step;
};
const withoutValue = (step: string, place: Place) => {
  const short = step.replace(/[=].*$/u, "]");
  return selects(joined(place, short), place.elements)
    ? short
    : tagInstead(step, place, joined({ ...place, after: "" }, short));
};
const byType = (step: string, place: Place) => {
  const { before, elements } = place;
  const plain = step.replaceAll("nth-child", "nth-of-type");
  if (selects(joined(place, plain), elements)) {
    return plain;
  }
  const own = joined({ ...place, after: "" }, step);
  const found = document.querySelectorAll(own);
  const [only] = found;
  const base = step.replaceAll(/:nth-child\(\d+\)/gu, "");
  if (found.length !== 1 || !only) {
    return step;
  }
  const same = [
    ...document.querySelectorAll([before, base].filter(Boolean).join(" ")),
  ];
  const position = same.indexOf(only);
  const typed = ` ${base.startsWith(">") ? "" : ">"} ${base}:nth-of-type(${position + 1})`;
  const choice = step.replace(/^.*:nth-child\(\d+\)/u, () => typed);
  return position !== -1 && selects(joined(place, choice), elements)
    ? choice
    : step;
};
const withFewerClasses = (step: string, place: Place) => {
  let result = step;
  const names = step
    .trim()
    .split(".")
    .slice(1)
    .map((name) => `.${name}`)
    .toSorted((one, two) => one.length - two.length);
  for (const name of names) {
    const shorter = result.replace(name, "").trim();
    const whole = joined(place, shorter);
    if (!whole || whole.startsWith(">") || whole.endsWith(">")) {
      break;
    }
    if (selects(whole, place.elements)) {
      result = shorter;
    }
  }
  return (result.match(/\./gu) ?? []).length > 2
    ? tagInstead(result, place, joined({ ...place, after: "" }, result))
    : result;
};
const shorten = (step: string, place: Place) => {
  let result = step;
  if (result.includes("]")) {
    result = withoutValue(result, place);
  }
  if (result.includes(">")) {
    const loose = result.replace(">", "");
    result = selects(joined(place, loose), place.elements) ? loose : result;
  }
  if (result.includes(":nth-child")) {
    result = byType(result, place);
  }
  return /\.\S+\.\S+/u.test(result) ? withFewerClasses(result, place) : result;
};

/** Drop what the path does not need to find the element. */
const reduce = (steps: string[], target: Element) => {
  const elements = meantBy(target);
  const [first = "", ...rest] = steps;
  const last = rest.pop();
  if (last === undefined) {
    return shorten(first, { after: "", before: "", elements });
  }
  const kept = [last];
  while (rest.length > 0) {
    const step = rest.pop() ?? "";
    const before = [first, ...rest].join(" ");
    const after = kept.join(" ");
    if (!selects(`${before} ${after}`, elements)) {
      kept.unshift(shorten(step, { after, before, elements }));
    }
  }
  const start = shorten(first, { after: kept.join(" "), before: "", elements });
  const before = [start, ...kept.slice(0, -1)].join(" ");
  const end = shorten(last, { after: "", before, elements });
  return [before, end].join(" ").replaceAll(">", "> ").trim();
};

/** A short selector for an element, through the shadow roots around it. */
export const pathTo = (element: Element): string => {
  const root = rootOf(element);
  if (root === document) {
    return reduce(levels(element, document), element);
  }
  const host = hostOf(root);
  let top = element;
  for (
    let parent = parentElementOf(top);
    parent;
    parent = parentElementOf(top)
  ) {
    top = parent;
  }
  const inside = levels(element, top)
    .map((step) => step.replace(/^>/u, "> "))
    .join(" ");
  return host ? `${pathTo(host)} |shadow-root| ${inside} ` : inside;
};
