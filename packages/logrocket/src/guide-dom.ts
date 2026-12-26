import { inspect, isString } from "./items.js";

/** Styles by property, in the order in which they are applied. */
export type Styles = ReadonlyMap<string, string>;
type Handler = (event: Event) => void;
export interface Part {
  attributes: Readonly<Record<string, string | undefined>>;
  checked?: boolean | undefined;
  children: Child[];
  disabled?: boolean | undefined;
  /** Parts with a key keep their element when they move, and lose it when it changes. */
  key?: string | undefined;
  on: Readonly<Record<string, Handler>>;
  onCreate?: ((element: Element) => void) | undefined;
  style: Styles;
  tag: string;
  value?: string | undefined;
}
export type Child = Part | string | undefined;
interface Rendered {
  children: Rendered[];
  node: Element | Text;
  part: Part | string;
  slot: number;
}

const noStyles: Styles = new Map();
/**
 * Read declarations. They are applied one by one through the CSSOM, which works on pages
 * whose content security policy forbids style attributes.
 */
export const css = (text: string): Styles =>
  new Map(
    text
      .split(";")
      .filter((rule) => rule.trim() !== "")
      .map((rule) => {
        const at = rule.indexOf(":");
        return [rule.slice(0, at).trim(), rule.slice(at + 1).trim()] as const;
      })
  );
const isText = (value: Part | Styles | string | undefined): value is string =>
  isString(inspect(value));
export const merge = (...styles: (Styles | string | undefined)[]): Styles =>
  new Map(
    styles.flatMap((style) => {
      const entries = isText(style) ? css(style) : style;
      return [...(entries ?? noStyles)];
    })
  );

type Details = Partial<Omit<Part, "children" | "tag">>;
export const part = (
  tag: string,
  details: Details = {},
  ...children: Child[]
): Part => ({
  attributes: {},
  children,
  on: {},
  style: noStyles,
  tag,
  ...details,
});
export const box = (style: Styles | undefined, ...children: Child[]) =>
  part("div", { style: style ?? noStyles }, ...children);

const svgNamespace = "http://www.w3.org/2000/svg";

const applyStyles = (element: Element, before: Styles, after: Styles) => {
  if (!(element instanceof HTMLElement || element instanceof SVGElement)) {
    return;
  }
  for (const name of before.keys()) {
    if (!after.has(name)) {
      element.style.removeProperty(name);
    }
  }
  for (const [name, value] of after) {
    if (before.get(name) !== value) {
      element.style.setProperty(name, value);
    }
  }
};
const applyDetails = (element: Element, before: Part, after: Part) => {
  applyStyles(element, before.style, after.style);
  for (const [name, value] of Object.entries(after.attributes)) {
    if (value !== undefined && before.attributes[name] !== value) {
      element.setAttribute(name, value);
    }
  }
  if (after.disabled !== undefined && before.disabled !== after.disabled) {
    element.toggleAttribute("disabled", after.disabled);
  }
  if (element instanceof HTMLInputElement && after.checked !== undefined) {
    element.checked = after.checked;
  }
  const isField =
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement;
  if (isField && after.value !== undefined && element.value !== after.value) {
    element.value = after.value;
  }
};

const create = (
  child: Part | string,
  slot: number,
  inSvg: boolean
): Rendered => {
  if (isText(child)) {
    return {
      children: [],
      node: document.createTextNode(child),
      part: child,
      slot,
    };
  }
  const isSvg = inSvg || child.tag === "svg";
  const element = isSvg
    ? document.createElementNS(svgNamespace, child.tag)
    : document.createElement(child.tag);
  const rendered: Rendered = {
    children: [],
    node: element,
    part: child,
    slot,
  };
  applyDetails(element, part(child.tag), child);
  for (const name of Object.keys(child.on)) {
    element.addEventListener(name, (event) => {
      if (!isText(rendered.part)) {
        rendered.part.on[name]?.(event);
      }
    });
  }
  for (const [index, inner] of child.children.entries()) {
    if (inner !== undefined) {
      const made = create(inner, index, isSvg);
      element.append(made.node);
      rendered.children.push(made);
    }
  }
  child.onCreate?.(element);
  return rendered;
};
const canReuse = (
  { part: known, slot }: Rendered,
  next: Part | string,
  at: number
) => {
  if (isText(known) || isText(next)) {
    return isText(known) && isText(next) && slot === at;
  }
  return (
    known.tag === next.tag &&
    known.key === next.key &&
    (next.key !== undefined || slot === at)
  );
};
// The two functions call each other, so they live on one object.
const renderer = {
  /** Change the children of an element to the described ones, and keep what fits. */
  patch(
    parent: Element,
    before: readonly Rendered[],
    children: readonly Child[]
  ): Rendered[] {
    const left = new Set(before);
    const isSvg = parent instanceof SVGElement;
    const matched = children.flatMap((child, slot) => {
      if (child === undefined) {
        return [];
      }
      const known = [...left].find((other) => canReuse(other, child, slot));
      if (known) {
        left.delete(known);
      }
      return [{ child, known, slot }];
    });
    const removed = new Set<Node | null>(Array.from(left, ({ node }) => node));
    let following = parent.firstChild;
    const rendered = matched.map(({ child, known, slot }) => {
      if (known) {
        renderer.update(known, child, slot);
        while (following && removed.has(following)) {
          following = following.nextSibling;
        }
      }
      const entry = known ?? create(child, slot, isSvg);
      if (entry.node === following) {
        following = following.nextSibling;
      } else if (following) {
        following.before(entry.node);
      } else {
        parent.append(entry.node);
      }
      return entry;
    });
    // Pages see the new parts before the old ones go, as with the original.
    for (const { node } of left) {
      node.remove();
    }
    return rendered;
  },
  update(known: Rendered, next: Part | string, slot: number) {
    const { node, part: before } = known;
    known.part = next;
    known.slot = slot;
    if (isText(next) || isText(before)) {
      if (node instanceof Text && isText(next) && node.data !== next) {
        node.data = next;
      }
      return;
    }
    if (node instanceof Element) {
      applyDetails(node, before, next);
      known.children = renderer.patch(node, known.children, next.children);
    }
  },
};
export const { patch } = renderer;
export type RenderedParts = ReturnType<typeof patch>;
