import {
  fieldsOf,
  isNumber,
  isText,
  textOf,
} from "@ownside/analytics-js/values";
import type { Fields, Value } from "@ownside/analytics-js/values";

import { create } from "./dom.js";
import type { Component, Theme } from "./template-theme.js";

/** One part of a layout that the account designed for its inbox. */
export interface TemplateNode {
  align?: string;
  borderRadius?: number | string;
  children?: TemplateNode[];
  direction?: string;
  gap?: number | string;
  height?: number | string;
  justify?: string;
  margin?: Partial<
    Record<"bottom" | "left" | "right" | "top", number | string>
  >;
  meta?: Value;
  name?: string;
  objectFit?: string;
  template?: TemplateNode;
  type: string;
  variant?: string;
  width?: number | string;
}
type Versions = { root: TemplateNode; version: string }[];
export type Templates = Record<string, Versions | Value>;

export interface TemplateOptions {
  formatDate: (value: string) => string;
  onAction: (data: Fields) => void;
  templates: Templates;
  theme: Theme;
}

const deepest = 10;
const headings = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
type Heading = "h1" | "h2" | "h3" | "h4" | "h5" | "h6";

const toLength = (value: number | string | undefined) => {
  if (isNumber(value)) {
    return `${value}px`;
  }
  return value === "fill" ? "100%" : (value ?? "");
};
const toFlex = (value = "") =>
  value === "start" || value === "end" ? `flex-${value}` : value;

const listTemplates = (templates: Templates) =>
  new Map(
    Object.entries(templates).flatMap(([name, versions]) => {
      const current =
        !name.startsWith("$") &&
        Array.isArray(versions) &&
        // SAFETY: The message service lists the versions of a layout under its name.
        (versions as Versions).find(({ version }) => version === "1");
      return current ? [[name, current.root] as const] : [];
    })
  );

const describe = (
  element: HTMLElement,
  type: string,
  name: string,
  variant?: string
) => {
  element.classList.add(`jist__${type}`);
  if (variant) {
    element.classList.add(`jist__${type}--${variant}`);
  }
  if (name !== type) {
    element.classList.add(`jist__${name}`);
  }
};

type Renderer = (node: TemplateNode, data: Fields) => HTMLElement | undefined;

/** Turns the layout of an inbox message into elements. */
class TemplateRenderer {
  #depth = 0;
  readonly #options: TemplateOptions;
  readonly #templates: ReadonlyMap<string, TemplateNode>;
  readonly #renderers: ReadonlyMap<string, Renderer>;

  constructor(options: TemplateOptions) {
    this.#options = options;
    this.#templates = listTemplates(options.templates);
    this.#renderers = new Map<string, Renderer>([
      ["action", (node, data) => this.#action(node, data)],
      ["button", (node, data) => this.#button(node, data)],
      ["date", (node, data) => this.#date(node, data)],
      ["dynamicLayout", (node, data) => this.#list(node, data)],
      ["heading", (node, data) => this.#heading(node, data)],
      ["image", (node, data) => this.#image(node, data)],
      ["layout", (node, data) => this.#layout(node, data)],
      ["template", (node, data) => this.render(node.name, data)],
      [
        "text",
        (node, data) => {
          const value = data[node.name ?? "text"] ?? "";
          return this.#text(create("p"), "text", node, String(value));
        },
      ],
    ]);
  }

  /** Render a layout by name. Layouts can use each other. */
  render(name: string | undefined, data: Fields) {
    const root = this.#templates.get(name ?? "");
    if (!root || this.#depth >= deepest) {
      return;
    }
    this.#depth += 1;
    const rendered = this.#render(root, data);
    this.#depth -= 1;
    return rendered;
  }

  #render(node: TemplateNode | undefined, data: Fields) {
    return node && this.#renderers.get(node.type)?.(node, data);
  }

  // eslint-disable-next-line class-methods-use-this -- Both kinds of lists share it.
  #box({ align, direction, gap, justify, margin }: TemplateNode) {
    const box = create("div");
    box.style.display = "flex";
    box.style.flexDirection = direction === "horizontal" ? "row" : "column";
    box.style.gap = gap ? toLength(gap) : "";
    box.style.alignItems = toFlex(align);
    box.style.justifyContent = toFlex(justify);
    for (const [side, value] of Object.entries(margin ?? {})) {
      box.style.setProperty(`margin-${side}`, toLength(value));
    }
    return box;
  }

  #layout(node: TemplateNode, data: Fields) {
    const box = this.#box(node);
    const isRow = node.direction === "horizontal";
    const grows = isRow && (!node.justify || node.justify === "start");
    const alignment = new Map([
      ["center", "center"],
      ["end", "right"],
    ]).get(isRow ? "" : (node.align ?? ""));
    for (const child of node.children ?? []) {
      const rendered = this.#render(child, data);
      if (!rendered) {
        continue;
      }
      if (grows && child.type === "layout") {
        rendered.style.flex = "1";
        rendered.style.minWidth = "0";
      }
      if (alignment) {
        rendered.style.textAlign = alignment;
      }
      box.append(rendered);
    }
    return box;
  }

  #list(node: TemplateNode, data: Fields) {
    const items = data[node.name ?? ""];
    if (!Array.isArray(items)) {
      return;
    }
    const box = this.#box(node);
    for (const item of items) {
      const rendered = this.#render(node.template, fieldsOf(item));
      if (rendered) {
        box.append(rendered);
      }
    }
    return box;
  }

  #action(node: TemplateNode, data: Fields) {
    const { name = "action" } = node;
    const area = create("div", { role: "button", tabIndex: 0 });
    describe(area, "action", name);
    for (const child of node.children ?? []) {
      const rendered = this.#render(child, data);
      if (rendered) {
        area.append(rendered);
      }
    }
    const act = (event: Event) => {
      event.stopPropagation();
      this.#options.onAction(fieldsOf(data[name]));
    };
    area.addEventListener("click", act);
    area.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        act(event);
      }
    });
    return area;
  }

  #text(
    element: HTMLElement,
    component: Component,
    { name = component, variant }: TemplateNode,
    text: string
  ) {
    describe(element, component, name, variant);
    this.#options.theme.apply(element, component, variant);
    element.textContent = text;
    return element;
  }

  #date(node: TemplateNode, data: Fields) {
    const value = data[node.name ?? "date"];
    const text = value ? this.#options.formatDate(String(value)) : "";
    return this.#text(create("time"), "date", node, text);
  }

  #heading(node: TemplateNode, data: Fields) {
    const { variant = "h3" } = node;
    // SAFETY: The set holds exactly these tags.
    const tag = (headings.has(variant) ? variant : "h3") as Heading;
    const value = data[node.name ?? "heading"] ?? "";
    const named = { ...node, variant };
    return this.#text(create(tag), "heading", named, String(value));
  }

  #button(node: TemplateNode, data: Fields) {
    const { name = "button" } = node;
    if (!data[name]) {
      return;
    }
    const settings = fieldsOf(data[name]);
    const button = create("button", {
      disabled: Boolean(settings.disabled),
      type: "button",
    });
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      this.#options.onAction(settings);
    });
    return this.#text(button, "button", node, textOf(settings.label) ?? "");
  }

  #image(node: TemplateNode, data: Fields) {
    const { name = "image", variant } = node;
    const source = data[name];
    if (!isText(source) || !source) {
      return;
    }
    const image = create("img", { alt: textOf(data.title) ?? "", src: source });
    image.style.width = toLength(node.width);
    image.style.height = toLength(node.height);
    image.style.objectFit = node.objectFit ?? "";
    image.style.borderRadius = toLength(node.borderRadius);
    const box = create("div", {}, image);
    describe(box, "image", name, variant);
    this.#options.theme.apply(box, "image", variant);
    return box;
  }
}

export const renderTemplate = (
  name: string | undefined,
  data: Fields,
  options: TemplateOptions
) => {
  const host = document.createElement("jist-template");
  const rendered = new TemplateRenderer(options).render(name, data);
  if (rendered) {
    host.append(rendered);
  }
  return host;
};
