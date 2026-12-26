import { later } from "@ownside/core/client";
import { safeLink, safeMedia } from "@ownside/widget/urls";

export type Child = Node | string | null | undefined;
export type Attributes = Record<
  string,
  string | number | boolean | null | undefined
>;

const checked = (name: string, value: string) => {
  if (name === "href") {
    return safeLink(value);
  }
  return name === "src" ? safeMedia(value) : value;
};

/** Build an element. Unlike the shared helper, it also takes custom element names. */
export const node = (
  tag: string,
  attributes: Attributes = {},
  ...children: Child[]
) => {
  const created = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value === null || value === undefined || value === false) {
      continue;
    }
    const text = checked(name, value === true ? "" : String(value));
    if (text !== undefined) {
      created.setAttribute(name, text);
    }
  }
  created.append(
    ...children.filter((child) => child !== null && child !== undefined)
  );
  return created;
};

/** Set styles through the object model, so no inline style policy applies. */
export const place = (
  target: ElementCSSInlineStyle,
  styles: Record<string, string>
) => {
  for (const [name, value] of Object.entries(styles)) {
    target.style.setProperty(name, value);
  }
};

const svgNamespace = "http://www.w3.org/2000/svg";
export const drawing = (
  tag: string,
  attributes: Record<string, string>,
  ...children: Node[]
) => {
  const created = document.createElementNS(svgNamespace, tag);
  for (const [name, value] of Object.entries(attributes)) {
    created.setAttribute(name, value);
  }
  created.append(...children);
  return created;
};

export const isPress = ({ key }: KeyboardEvent) =>
  key === " " || key === "Enter";

/** Run a task on a click and on Space or Enter. */
export const onPress = (target: Element, task: (event: Event) => void) => {
  target.addEventListener("click", task);
  target.addEventListener("keyup", (event) => {
    // SAFETY: A keyup event of an element is always a keyboard event.
    if (isPress(event as KeyboardEvent)) {
      task(event);
    }
  });
};

export const tabStops = (root: ParentNode) =>
  [
    ...root.querySelectorAll<HTMLElement>(
      'a, button, input, textarea, select, details, [tabindex]:not([tabindex="-1"])'
    ),
  ].filter((item) => !item.hasAttribute("disabled"));

export const focusOn = (target: Element | null | undefined) => {
  // SAFETY: Elements without a focus method are skipped by the optional call.
  (target as HTMLElement | null | undefined)?.focus?.({ preventScroll: true });
};

/** Focus an element, and repeat it a few times in case the page takes focus back. */
export const holdFocus = (
  signal: AbortSignal,
  target: HTMLElement,
  tries = 5
) => {
  const { ownerDocument } = target;
  if (tries <= 0 || ownerDocument.activeElement === target) {
    return;
  }
  focusOn(target);
  later(signal, 200, () => {
    if (target.isConnected) {
      holdFocus(signal, target, tries - 1);
    }
  });
};

/** Give focus back to what had it before content opened. */
export const returnFocus = (target: Element | null | undefined) => {
  if (target?.tagName !== "BODY" || target.hasAttribute("tabindex")) {
    focusOn(target);
    return;
  }
  target.setAttribute("tabindex", "-1");
  focusOn(target);
  setTimeout(() => target.removeAttribute("tabindex"), 500);
};

/** Run a task after the next frame, or shortly after when nothing is painted. */
export const nextFrame = (signal: AbortSignal, task: () => void) => {
  let done = false;
  const run = () => {
    if (!done && !signal.aborted) {
      done = true;
      task();
    }
  };
  requestAnimationFrame(run);
  later(signal, 200, run);
};

const imports = /@import\s[^;]+;/giu;
const constructed = (view: Window & typeof globalThis, text: string) => {
  const sheet = new view.CSSStyleSheet();
  sheet.replaceSync(text.replaceAll(imports, ""));
  return sheet;
};

/**
 * Style a document. Later sheets win over earlier ones. Imports, such as web
 * fonts, need a style element because constructed sheets ignore them.
 */
export const styleDocument = (target: Document, sheets: string[]) => {
  const view = target.defaultView;
  if (!view) {
    return () => {
      // The document has no window, so nothing was styled.
    };
  }
  const added = sheets.filter(Boolean).map((text) => constructed(view, text));
  target.adoptedStyleSheets = [...target.adoptedStyleSheets, ...added];
  const loaded = sheets.flatMap((text) => text.match(imports) ?? []);
  const style = target.createElement("style");
  style.textContent = loaded.join("\n");
  if (loaded.length > 0) {
    target.head.append(style);
  }
  return () => {
    style.remove();
    target.adoptedStyleSheets = target.adoptedStyleSheets.filter(
      (sheet) => !added.includes(sheet)
    );
  };
};

/**
 * Put content in an empty frame that is part of the page. Some browsers replace
 * the first document of a frame when it loads, so the content moves along.
 */
export const fillFrame = (
  frame: HTMLIFrameElement,
  sheets: string[],
  content: Node[],
  ready?: (target: Document) => void
) => {
  let filled: Document | undefined;
  const fill = () => {
    const target = frame.contentDocument;
    if (!target || target === filled) {
      return;
    }
    filled = target;
    const referrer = target.createElement("meta");
    referrer.name = "referrer";
    referrer.content = "origin";
    target.head.append(referrer);
    styleDocument(target, sheets);
    target.body.append(...content);
    ready?.(target);
  };
  frame.addEventListener("load", fill);
  fill();
};

export const frameNode = (attributes: Attributes = {}) => {
  // SAFETY: The tag name decides the type of the element.
  const frame = node("iframe", {
    allowfullscreen: true,
    ...attributes,
  }) as HTMLIFrameElement;
  place(frame, { border: "none", "color-scheme": "none" });
  return frame;
};
