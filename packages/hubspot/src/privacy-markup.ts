const elements = new Set(
  [
    "a b blockquote br caption cite code dd div dl dt em font h1 h2 h3 h4 h5 h6",
    "i li ol p pre q small span strike strong sub sup u ul",
  ]
    .join(" ")
    .split(" ")
);
const attributes = new Map([
  ["a", ["href", "title", "target"]],
  ["blockquote", ["cite"]],
  ["ol", ["start", "type"]],
  ["q", ["cite"]],
  ["span", ["class"]],
  ["ul", ["type"]],
]);
const webSchemes = new Set(["http", "https"]);
const linkSchemes = new Set([...webSchemes, "mailto"]);

const isSafeAddress = (name: string, value: string) => {
  const schemes = name === "href" ? linkSchemes : webSchemes;
  const scheme = /^(?<name>[^#/?]*?):/u.exec(value)?.groups?.name;
  return (
    scheme === undefined ||
    schemes.has(scheme.replaceAll(/[^+.\w-]/gu, "").toLowerCase())
  );
};
const copyInto = (target: Element, source: Node) => {
  for (const child of source.childNodes) {
    if (child instanceof Text) {
      target.append(document.createTextNode(child.data));
      continue;
    }
    if (!(child instanceof Element)) {
      continue;
    }
    const name = child.localName;
    let parent: Element = target;
    if (elements.has(name)) {
      const copy = document.createElement(name);
      for (const key of attributes.get(name) ?? []) {
        const value = child.getAttribute(key);
        const isAddress = key === "href" || key === "cite";
        if (value !== null && (!isAddress || isSafeAddress(key, value))) {
          copy.setAttribute(key, value);
        }
      }
      if (name === "a") {
        copy.setAttribute("rel", "noopener");
      }
      target.append(copy);
      parent = copy;
    }
    if (name !== "script" && name !== "style") {
      copyInto(parent, child);
    }
  }
};

/** Keep only text formatting and links in the wording of an account. */
export const plainMarkup = (html: string) => {
  const template = document.createElement("template");
  template.innerHTML = html;
  const target = document.implementation
    .createHTMLDocument("")
    .createElement("div");
  copyInto(target, template.content);
  target.normalize();
  return target.innerHTML;
};
