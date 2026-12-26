import { safeLink, safeMedia } from "./urls.js";

export type Child = Node | string | null | undefined;
type Attributes = Record<string, string | number | boolean | null | undefined>;

const blocked = /^on|^(?:style|srcdoc|action|formaction)$/iu;

const allowedValue = (name: string, value: string) => {
  if (name === "href") {
    return safeLink(value);
  }
  return name === "src" ? safeMedia(value) : value;
};

/** Build an element from text and checked attributes. Strings never become markup. */
export const element = <Tag extends keyof HTMLElementTagNameMap>(
  tag: Tag,
  attributes: Attributes = {},
  ...children: Child[]
) => {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (
      value === null ||
      value === undefined ||
      value === false ||
      blocked.test(name)
    ) {
      continue;
    }
    const text = allowedValue(name, value === true ? "" : String(value));
    if (text !== undefined) {
      node.setAttribute(name, text);
    }
  }
  node.append(
    ...children.filter((child) => child !== null && child !== undefined)
  );
  return node;
};

const svgNamespace = "http://www.w3.org/2000/svg";
const paths = {
  attach:
    "M16.5 6v11.5a4 4 0 0 1-8 0V5a2.5 2.5 0 0 1 5 0v10.5a1 1 0 0 1-2 0V6H10v9.5a2.5 2.5 0 0 0 5 0V5a4 4 0 0 0-8 0v12.5a5.500 5.500 0 0 0 11 0V6z",
  back: "M15.4 7.4 14 6l-6 6 6 6 1.400-1.400L10.800 12z",
  chat: "M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H8l-4 4v-4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z",
  close:
    "M19 6.400 17.600 5 12 10.600 6.400 5 5 6.400 10.600 12 5 17.600 6.400 19 12 13.400 17.600 19 19 17.600 13.400 12z",
  send: "M2 21 23 12 2 3v7l15 2-15 2z",
} as const;
export type IconName = keyof typeof paths;

export const icon = (name: IconName) => {
  const svg = document.createElementNS(svgNamespace, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svgNamespace, "path");
  path.setAttribute("d", paths[name]);
  path.setAttribute("fill", "currentColor");
  svg.append(path);
  return svg;
};

export const iconButton = (
  name: IconName,
  label: string,
  className = "icon"
) => {
  const button = element("button", {
    "aria-label": label,
    class: className,
    title: label,
    type: "button",
  });
  button.append(icon(name));
  return button;
};
