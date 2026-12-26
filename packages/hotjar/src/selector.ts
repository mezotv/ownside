import { parentOf } from "./privacy.js";

const shadowMark = "hj-shadow:";
const special = /[#@&~=<>`':"!;,?%}{.*+|[\]()/^$]/gu;
const specialOrSpace = /[\s#@&~=<>`':"!;,?%}{.*+|[\]()/^$]/gu;
const temporaryClasses = new Set([
  "over",
  "hover",
  "active",
  "selected",
  "scrolled",
]);
const generatedClass =
  /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/u;
const mostClasses = 5;

/** Collapse spaces. Names that YUI generates change on every page. */
const readName = (text: string | null) => {
  const name = (text ?? "").replaceAll(/\s\s+/gu, " ").trim();
  return name.includes("yui_") ? "" : name;
};
const escapeDigit = (name: string) =>
  name
    .replace(/^-(?<digit>\d)/u, String.raw`-\3$<digit> `)
    .replace(/^(?<digit>\d)/u, String.raw`\3$<digit> `);
const idName = (element: Element) => {
  const name = readName(element.getAttribute("id"));
  return name === "-"
    ? ""
    : escapeDigit(name.replaceAll(specialOrSpace, String.raw`\$&`));
};
const words = (text: string) =>
  text === ""
    ? []
    : text
        .replaceAll(special, String.raw`\$&`)
        .split(/\s/u)
        .filter(
          (name) =>
            name && !temporaryClasses.has(name) && !generatedClass.test(name)
        )
        .slice(0, mostClasses);
const classNames = (element: Element) => {
  const name = readName(element.getAttribute("class"));
  return name === "-"
    ? ""
    : words(name)
        .map((word) => `.${escapeDigit(word)}`)
        .join("");
};

const ignored = "data-hj-ignore-attributes";
const ignoresAttributes = (element: Element) =>
  document.body.hasAttribute(ignored) ||
  element.closest(`[${ignored}]`) !== null;
const inShadow = (element: Element) =>
  element.getRootNode() instanceof ShadowRoot;

/** The parent in the flattened tree. A slotted element belongs to the slot's parent. */
const displayParent = (element: Element) => {
  let slot = element.assignedSlot;
  while (slot?.assignedSlot) {
    slot = slot.assignedSlot;
  }
  const parent = parentOf(slot ?? element);
  return parent instanceof Element ? parent : undefined;
};

const pathOf = (start: Element) => {
  let path = "";
  let element: Element | undefined = start;
  while (element) {
    if (element.localName === "html") {
      return `html${path}`;
    }
    let step = element.nodeName.toLowerCase().replaceAll(/[^\w-]/gu, "");
    if (element.shadowRoot && path) {
      step = shadowMark + step;
    }
    if (!ignoresAttributes(element) && !inShadow(element)) {
      const id = idName(element);
      if (id) {
        return `${step}#${id}${path}`;
      }
      if (step !== "body") {
        step += classNames(element);
      }
    }
    path = `>${step}${path}`;
    element = displayParent(element);
  }
  return path;
};

const query = (selector: string): Element[] => {
  try {
    return [...document.querySelectorAll(selector)];
  } catch {
    // A detached element has a path that starts with ">".
    return [];
  }
};
const matches = (element: Element, selector: string) => {
  try {
    return element.matches(selector);
  } catch {
    return false;
  }
};
const childrenOf = (root: Element | ShadowRoot) => [
  ...[...root.children]
    .filter((child) => child instanceof HTMLSlotElement)
    .flatMap((slot) => slot.assignedElements({ flatten: true })),
  ...root.children,
];
/** Follow a path through shadow roots, which querySelectorAll cannot enter. */
const queryDeep = (selector: string) => {
  const end = selector.indexOf(">", selector.indexOf(shadowMark));
  const hosts = query(selector.slice(0, end).replaceAll(shadowMark, ""));
  const steps = selector
    .slice(end + 1)
    .replaceAll(shadowMark, "")
    .split(">");
  let found = hosts;
  for (const step of steps) {
    found = found.flatMap((element) =>
      childrenOf(element.shadowRoot ?? element).filter((child) =>
        matches(child, step)
      )
    );
  }
  return found;
};

const numbered = (element: Element, selector: string) => {
  const found = selector.includes(shadowMark)
    ? queryDeep(selector)
    : query(selector);
  return `${Math.max(found.indexOf(element), 0)}:${selector}`;
};

/** Describe an element by its full path, up to the nearest ID. */
export const fullSelector = (element: Element) =>
  numbered(element, pathOf(element));

/** Describe an element by its ID, its name or its path. The number picks one match. */
export const shortSelector = (element: Element) => {
  if (!ignoresAttributes(element) && !inShadow(element)) {
    const id = idName(element);
    if (id) {
      return `0:#${id}`;
    }
    const name = words(readName(element.getAttribute("name"))).join(" ");
    if (name) {
      return numbered(element, `*[name="${name}"]`);
    }
  }
  return fullSelector(element);
};
