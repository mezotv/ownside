type Attributes = Record<string, boolean | number | string | null | undefined>;

/** Build an element with the names that pages and accounts rely on. */
export const node = <Tag extends keyof HTMLElementTagNameMap>(
  tag: Tag,
  attributes: Attributes = {},
  ...children: (Node | string | false | null | undefined)[]
) => {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value !== undefined && value !== null && value !== false) {
      element.setAttribute(name, value === true ? "" : String(value));
    }
  }
  for (const child of children) {
    if (child !== undefined && child !== null && child !== false) {
      element.append(child);
    }
  }
  return element;
};

/** Add CSS to the page until the signal aborts. */
export const addStyle = (id: string, css: string, signal: AbortSignal) => {
  const style = node("style", { id, type: "text/css" }, css);
  document.head.append(style);
  signal.addEventListener("abort", () => style.remove(), { once: true });
};

const svgNamespace = "http://www.w3.org/2000/svg";
/** Draw one of our own glyphs in the text color. */
export const glyph = (
  path: string,
  { className, id }: { className?: string; id: string }
) => {
  const svg = document.createElementNS(svgNamespace, "svg");
  svg.setAttribute("id", id);
  svg.setAttribute("viewBox", "0 0 32 32");
  if (className) {
    svg.setAttribute("class", className);
  }
  const line = document.createElementNS(svgNamespace, "path");
  line.setAttribute("d", path);
  line.setAttribute("fill", "none");
  line.setAttribute("stroke", "currentColor");
  line.setAttribute("stroke-linecap", "round");
  line.setAttribute("stroke-width", "3");
  svg.append(line);
  return svg;
};

/** Run a task once the document has been parsed. */
export const whenParsed = (signal: AbortSignal, task: () => void) => {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", task, { once: true, signal });
  } else {
    task();
  }
};

/** Run a task the first time that a visitor can see an element. */
export const whenSeen = (
  element: Element,
  signal: AbortSignal,
  task: () => void
) => {
  if (signal.aborted) {
    return;
  }
  const observer = new IntersectionObserver((entries) => {
    if (entries.some(({ isIntersecting }) => isIntersecting)) {
      observer.disconnect();
      task();
    }
  });
  observer.observe(element);
  signal.addEventListener("abort", () => observer.disconnect(), {
    once: true,
  });
};
