/** Elements that could load code. */
const removed =
  "script,noscript,object,embed,applet,base,meta,template,link:not([rel=stylesheet])";
const addresses = new Set([
  "action",
  "data",
  "data-item-url",
  "data-redirection-url",
  "formaction",
  "href",
  "src",
  "xlink:href",
]);
/** Links that do nothing. Insider's templates use them for buttons. */
const inert = /^javascript:\s*(?:void\s*\(?\s*0?\s*\)?)?\s*;?$/iu;
// Browsers ignore white space and control characters in front of and inside a scheme.
const schemeOf = (address: string) =>
  /^(?<scheme>[a-z][\d+.a-z-]*):/iu
    // eslint-disable-next-line no-control-regex
    .exec(address.replaceAll(/[\u0000-\u0020]/gu, ""))
    ?.groups?.scheme?.toLowerCase();

/** Whether an address could run code. */
export const runsCode = (address: string) =>
  ["data", "javascript", "vbscript"].includes(schemeOf(address) ?? "");

/** Whether an attribute could run code. */
export const isUnsafe = (element: Element, name: string, value: string) => {
  if (name.startsWith("on") || name === "srcdoc") {
    return true;
  }
  if (!addresses.has(name) || inert.test(value.trim())) {
    return false;
  }
  const scheme = schemeOf(value);
  return (
    scheme === "javascript" ||
    scheme === "vbscript" ||
    (scheme === "data" && !(element instanceof HTMLImageElement))
  );
};

/** Turn a template into elements, without anything that runs code. */
export const cleanHtml = (html: string) => {
  const parsed = document.createElement("template");
  parsed.innerHTML = html;
  const { content } = parsed;
  for (const element of content.querySelectorAll(removed)) {
    element.remove();
  }
  // An animation could change an address after this check.
  for (const element of content.querySelectorAll("animate,set")) {
    if (/href/iu.test(element.getAttribute("attributeName") ?? "")) {
      element.remove();
    }
  }
  for (const element of content.querySelectorAll("*")) {
    // The list of attributes changes while it is read, so walk through a copy of the names.
    for (const name of element.getAttributeNames()) {
      const value = element.getAttribute(name) ?? "";
      if (isUnsafe(element, name.toLowerCase(), value)) {
        element.removeAttribute(name);
      }
    }
  }
  return content;
};
