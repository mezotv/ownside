import { memberOf } from "@ownside/core/forms";

const classesOf = (element: Element) =>
  (element.getAttribute("class") ?? "").split(/\s+/u).filter(Boolean);

const isPlain = (character: string) =>
  /[\w-]/u.test(character) || (character.codePointAt(0) ?? 0) >= 160;
const escapeName = (name: string) => {
  if (/^-?[a-zA-Z_][\w-]*$/u.test(name)) {
    return name;
  }
  const needsStart = /^(?:\d|-[\d-]?)/u.test(name);
  return Array.from({ length: name.length }, (_, index) => {
    const character = name.charAt(index);
    if (isPlain(character) && !(needsStart && index === 0)) {
      return character;
    }
    const code = (character.codePointAt(0) ?? 0).toString(16).padStart(2, "0");
    return `\\${code}${index === name.length - 1 ? "" : " "}`;
  }).join("");
};

/** Name an element among the children of its parent. */
const nameAmong = (element: Element, parent: ParentNode, isTarget: boolean) => {
  const tag = element.nodeName.toLowerCase();
  const own = classesOf(element);
  const siblings = [...memberOf(parent, "children")];
  const alike = siblings.filter(
    (sibling) => sibling !== element && sibling.nodeName.toLowerCase() === tag
  );
  const isRepeated = new Set(own).size !== own.length;
  const looksTheSame = alike.some((sibling) => {
    const theirs = classesOf(sibling);
    return !isRepeated && own.every((name) => theirs.includes(name));
  });
  const type = element.getAttribute("type");
  const suffix =
    isTarget && tag === "input" && type && !element.getAttribute("class")
      ? `[type="${type}"]`
      : "";
  if (looksTheSame) {
    return `${tag}${suffix}:nth-child(${siblings.indexOf(element) + 1})`;
  }
  const classes = own.map((name) => `.${escapeName(name)}`).join("");
  return `${tag}${suffix}${alike.length > 0 ? classes : ""}`;
};

/** A short CSS selector that finds the element, up to the nearest ID. */
export const selectorOf = (target: Element) => {
  const steps: string[] = [];
  let current: Node | null = target;
  while (current instanceof Element) {
    const id = current.getAttribute("id");
    const parent: ParentNode | null = memberOf(current, "parentNode");
    if (id || !parent || parent === document) {
      const tag = current.nodeName.toLowerCase();
      steps.push(id ? `${tag}#${escapeName(id)}` : tag);
      break;
    }
    steps.push(nameAmong(current, parent, current === target));
    current = parent;
  }
  return steps.toReversed().join(" > ");
};
