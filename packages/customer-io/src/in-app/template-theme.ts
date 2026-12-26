import {
  fieldsOf,
  isFields,
  isNumber,
  isPresent,
  readPath,
} from "@ownside/analytics-js/values";
import type { Fields, Value } from "@ownside/analytics-js/values";

export type Component = "button" | "date" | "heading" | "image" | "text";

const textProperties = {
  "text.color": "color",
  "text.fontFamily": "font-family",
  "text.fontSize": "font-size",
  "text.fontWeight": "font-weight",
  "text.letterSpacing": "letter-spacing",
  "text.lineHeight": "line-height",
};
const spaceProperties = {
  "margin.bottom": "margin-bottom",
  "margin.left": "margin-left",
  "margin.right": "margin-right",
  "margin.top": "margin-top",
  "padding.bottom": "padding-bottom",
  "padding.left": "padding-left",
  "padding.right": "padding-right",
  "padding.top": "padding-top",
};
const clamp = { "text.maxLines": "-webkit-line-clamp" };
const properties: Record<Component, Record<string, string>> = {
  button: {
    ...textProperties,
    ...spaceProperties,
    "background.color": "background-color",
    "border.color": "border-color",
    "border.radius": "border-radius",
    "border.width": "border-width",
    minHeight: "min-height",
    minWidth: "min-width",
  },
  date: { ...textProperties, ...spaceProperties },
  heading: { ...textProperties, ...spaceProperties, ...clamp },
  image: { ...spaceProperties, "border.radius": "border-radius" },
  text: { ...textProperties, ...spaceProperties, ...clamp },
};
const defaults: Record<Component, Record<string, string>> = {
  button: {
    "background-color": "#4f46e5",
    "border-radius": "6px",
    "font-size": "14px",
    "font-weight": "500",
    "line-height": "1",
    padding: "8px 16px",
  },
  date: { "font-size": "12px", "font-weight": "400", "line-height": "1.4" },
  heading: { "font-size": "16px", "font-weight": "600", "line-height": "1.3" },
  image: {},
  text: { "font-size": "14px", "font-weight": "400", "line-height": "1.5" },
};
const stateColors = {
  active: { background: "#3730a3", text: "#ffffff" },
  disabled: { background: "#c7d2fe", text: "#a5b4fc" },
  hover: { background: "#4338ca", text: "#ffffff" },
};
const withoutUnit = /(?:fontWeight|maxLines|lineHeight|opacity)$/u;
const normalAtZero = /(?:lineHeight|letterSpacing)$/u;

const toCss = (path: string, value: Value) => {
  if (value === 0 && normalAtZero.test(path)) {
    return "normal";
  }
  return isNumber(value) && !withoutUnit.test(path)
    ? `${value}px`
    : String(value);
};

/** Look a value up in the variant, then in the component, dark values first. */
export class Theme {
  readonly isDark: boolean;
  readonly #layers: Fields[];

  constructor(theme: Fields | undefined, isDark: boolean) {
    this.isDark = isDark;
    this.#layers = [
      ...(isDark ? [fieldsOf(readPath(theme, "modes.dark"))] : []),
      theme ?? {},
    ];
  }

  #read(component: Component, variant: string | undefined, path: string) {
    const starts = variant
      ? [`${component}.${variant}`, component]
      : [component];
    for (const start of starts) {
      for (const layer of this.#layers) {
        const value = readPath(layer, `${start}.${path}`);
        if (isPresent(value) && value !== "" && !isFields(value)) {
          return toCss(path, value);
        }
      }
    }
  }

  apply(element: HTMLElement, component: Component, variant?: string) {
    const { style } = element;
    for (const [name, value] of Object.entries(defaults[component])) {
      style.setProperty(name, value);
    }
    if (component !== "image") {
      const isLight = component !== "button" && !this.isDark;
      style.color = isLight ? "#000000" : "#ffffff";
    }
    for (const [path, name] of Object.entries(properties[component])) {
      const value = this.#read(component, variant, path);
      if (value !== undefined) {
        style.setProperty(name, value);
      }
    }
    if (component === "button") {
      this.#applyButton(style, variant);
    }
  }

  /** Inline colors would win over the states, so buttons read variables. */
  #applyButton(style: CSSStyleDeclaration, variant: string | undefined) {
    const read = (path: string) => this.#read("button", variant, path);
    const shadow = ["offsetX", "offsetY", "blur"].map(
      (name) => read(`shadow.${name}`) ?? "0"
    );
    style.boxShadow = `${shadow.join(" ")} ${read("shadow.color") ?? "transparent"}`;
    const background = read("background.color");
    const text = read("text.color");
    style.setProperty("--gist-background", background ?? "#4f46e5");
    style.setProperty("--gist-text", text ?? "#ffffff");
    for (const [state, colors] of Object.entries(stateColors)) {
      style.setProperty(
        `--gist-${state}-background`,
        read(`states.${state}.background.color`) ??
          background ??
          colors.background
      );
      style.setProperty(
        `--gist-${state}-text`,
        read(`states.${state}.text.color`) ?? text ?? colors.text
      );
    }
    style.removeProperty("background-color");
    style.removeProperty("color");
  }
}

export const templateStyles = `
jist-template { display: block; }
.jist__heading, .jist__text {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
}
.jist__heading, .jist__text, .jist__date { margin: 0; padding: 0; }
.jist__button {
  align-items: center;
  appearance: none;
  background-color: var(--gist-background);
  border: 0 solid transparent;
  color: var(--gist-text);
  cursor: pointer;
  display: inline-flex;
  font-family: inherit;
  justify-content: center;
  transition: background-color 0.15s ease, color 0.15s ease;
}
.jist__button:hover {
  background-color: var(--gist-hover-background);
  color: var(--gist-hover-text);
}
.jist__button:active {
  background-color: var(--gist-active-background);
  color: var(--gist-active-text);
}
.jist__button:disabled {
  background-color: var(--gist-disabled-background);
  color: var(--gist-disabled-text);
  cursor: not-allowed;
}
.jist__image { display: block; max-width: 100%; overflow: hidden; }
.jist__image img { border-radius: inherit; display: block; }
.jist__action { -webkit-tap-highlight-color: transparent; cursor: pointer; }
.jist__action:focus-visible {
  border-radius: 4px;
  outline: 2px solid #4f46e5;
  outline-offset: 2px;
}
`;
