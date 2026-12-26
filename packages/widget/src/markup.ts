const removed = [
  "applet",
  "base",
  "embed",
  "frame",
  "frameset",
  "iframe",
  "link:not([rel=stylesheet])",
  "meta",
  "object",
  "script",
].join(",");
// An SVG animation can rewrite a checked address after insertion.
const animated = "animate,animateMotion,animateTransform,set";
const addresses = new Set([
  "action",
  "background",
  "cite",
  "formaction",
  "href",
  "poster",
  "src",
  "xlink:href",
]);
const protocols = new Set(["blob:", "http:", "https:", "mailto:", "tel:"]);
const base = "https://markup.invalid/";
const image = /^data:image\/(?:avif|bmp|gif|jpeg|png|webp|x-icon)[;,]/iu;

/** Tell whether an address in account markup can be kept without running code. */
export const isPassiveAddress = (value: string) => {
  const trimmed = value.trim();
  return (
    image.test(trimmed) ||
    (URL.canParse(trimmed, base) &&
      protocols.has(new URL(trimmed, base).protocol))
  );
};

/** Tell whether an attribute in account markup can be kept without running code. */
export const isPassiveAttribute = (name: string, value: string) => {
  const key = name.toLowerCase();
  if (key.startsWith("on") || key === "srcdoc" || key === "ping") {
    return false;
  }
  return !addresses.has(key) || isPassiveAddress(value);
};

const clean = (root: ParentNode) => {
  for (const node of root.querySelectorAll(removed)) {
    node.remove();
  }
  for (const node of root.querySelectorAll(animated)) {
    if (/href$/iu.test(node.getAttribute("attributeName") ?? "")) {
      node.remove();
    }
  }
  for (const node of root.querySelectorAll("*")) {
    for (const name of node.getAttributeNames()) {
      if (!isPassiveAttribute(name, node.getAttribute(name) ?? "")) {
        node.removeAttribute(name);
      }
    }
    if (node instanceof HTMLTemplateElement) {
      clean(node.content);
    }
  }
};

/**
 * Parse HTML that the site's own account authored. Unlike `sanitizeHtml`, this
 * keeps classes, IDs, styles and forms so that page CSS and selectors still
 * apply. Scripts, embedded documents, event handlers and code URLs are removed.
 */
export const accountMarkup = (html: string) => {
  // The parser document has no browsing context, so nothing loads or runs in it.
  const inert = document.implementation.createHTMLDocument("");
  const template = inert.createElement("template");
  template.innerHTML = html;
  for (const sheet of template.content.querySelectorAll("link")) {
    sheet.remove();
  }
  clean(template.content);
  return document.importNode(template.content, true);
};

/**
 * Clean a whole page that the site's own account authored, for the `srcdoc` of a
 * sandboxed frame. It keeps style sheets, which only reach the frame.
 */
export const accountDocument = (html: string) => {
  const page = new DOMParser().parseFromString(html, "text/html");
  clean(page);
  return `<!doctype html>${page.documentElement.outerHTML}`;
};
