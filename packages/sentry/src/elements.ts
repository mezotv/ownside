const annotations = ["sentryComponent", "sentryElement"];
const described = ["aria-label", "type", "name", "title", "alt"];

const annotation = (element: Element) => {
  if (element instanceof HTMLElement) {
    const name = annotations.find((key) => element.dataset[key]);
    return name && element.dataset[name];
  }
};

type ReadAttribute = (element: Element, name: string) => string | null;
const readRaw: ReadAttribute = (element, name) => element.getAttribute(name);

const describeOne = (element: Element, keys: string[], read: ReadAttribute) => {
  const component = annotation(element);
  if (component) {
    return component;
  }
  const attributes = (names: string[]) =>
    names
      .filter((name) => element.getAttribute(name))
      .map((name) => `[${name}="${read(element, name)}"]`)
      .join("");
  let identity = attributes(keys);
  if (!identity) {
    // Forms can shadow id and className with a named control.
    const id = element.getAttribute("id");
    const names = element.getAttribute("class")?.split(/\s+/u) ?? [];
    const classes =
      element.getAttribute("class") && !(element instanceof SVGElement)
        ? names.map((name) => `.${name}`).join("")
        : "";
    identity = (id ? `#${id}` : "") + classes;
  }
  return element.tagName.toLowerCase() + identity + attributes(described);
};

/** Describe an element and up to four ancestors as a selector-like path. */
export const describeElement = (
  target: Node | null | undefined,
  keys: string[] = [],
  limit = 80,
  read = readRaw
) => {
  if (!target) {
    return "<unknown>";
  }
  const path: string[] = [];
  let node: Node | null = target;
  while (node && path.length < 5) {
    const text = node instanceof Element ? describeOne(node, keys, read) : "";
    const length = path.join("").length + path.length * 3 + text.length;
    if (text === "html" || (path.length > 0 && length >= limit)) {
      break;
    }
    path.unshift(text);
    node = node.parentNode;
  }
  return path.join(" > ");
};

/** Find the component name that Sentry's build plugins write into the markup. */
export const componentName = (target: EventTarget | null | undefined) => {
  let node = target instanceof Node ? target : null;
  for (let height = 0; node && height < 5; height += 1) {
    const name = node instanceof Element ? annotation(node) : undefined;
    if (name) {
      return name;
    }
    node = node.parentNode;
  }
};
