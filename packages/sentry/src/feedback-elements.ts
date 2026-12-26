/** Marks the forms of this package, which no replay may record. */
export const ownInterface = "data-ownside-sentry";

type Attributes = Record<string, string | number | boolean | undefined>;
const assign = (target: Element, attributes: Attributes) => {
  for (const [name, value] of Object.entries(attributes)) {
    if (value !== undefined && value !== false) {
      target.setAttribute(name, value === true ? "" : String(value));
    }
  }
};

/** Create an element. Attributes that are false or undefined are left out. */
export const element = <Tag extends keyof HTMLElementTagNameMap>(
  tag: Tag,
  attributes: Attributes = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[Tag] => {
  const created = document.createElement(tag);
  assign(created, attributes);
  created.append(...children);
  return created;
};

const vector = (tag: string, attributes: Attributes) => {
  const created = document.createElementNS("http://www.w3.org/2000/svg", tag);
  assign(created, attributes);
  return created;
};
const lineIcon = (size: number, color: string, ...paths: string[]) => {
  const icon = vector("svg", {
    "aria-hidden": "true",
    fill: "none",
    height: size,
    stroke: color,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "stroke-width": 1.5,
    viewBox: "0 0 20 20",
    width: size,
  });
  icon.append(...paths.map((line) => vector("path", { d: line })));
  return icon;
};

/** A speech bubble with an exclamation mark. */
export const feedbackIcon = () =>
  lineIcon(
    20,
    "var(--actor-color, var(--foreground))",
    "M3 3h14v11H9l-4 4v-4H3z",
    "M10 6v3.5",
    "M10 11.5v.1"
  );
export const successIcon = () =>
  lineIcon(
    17,
    "currentColor",
    "M10 2a8 8 0 1 0 0 16a8 8 0 0 0 0-16",
    "M6 10l3 3l5-6"
  );
export const closeIcon = () => {
  const icon = lineIcon(25, "#2b2233", "M7 7l6 6", "M13 7l-6 6");
  icon.prepend(vector("circle", { cx: 10, cy: 10, fill: "white", r: 9 }));
  return icon;
};
