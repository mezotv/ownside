import { isPassiveAttribute } from "@ownside/widget/markup";

// Scripts are on, so the browser would never show the content of <noscript>.
const removed =
  "base,embed,frame,frameset,meta[http-equiv],noscript,object,script";
const animated = "animate,animateMotion,animateTransform,set";

/**
 * Tell whether a change of this element can run code: text in an empty script
 * runs, and a new base address moves every later relative script.
 */
export const canRunCode = ({ localName }: Element) =>
  localName === "base" || localName === "script";

const clean = (root: DocumentFragment) => {
  for (const element of root.querySelectorAll(removed)) {
    element.remove();
  }
  // An animation can rewrite a checked address later.
  for (const element of root.querySelectorAll(animated)) {
    if (/href$/iu.test(element.getAttribute("attributeName") ?? "")) {
      element.remove();
    }
  }
  for (const element of root.querySelectorAll("*")) {
    for (const name of element.getAttributeNames()) {
      if (!isPassiveAttribute(name, element.getAttribute(name) ?? "")) {
        element.removeAttribute(name);
      }
    }
    if (element instanceof HTMLTemplateElement) {
      clean(element.content);
    }
  }
};

/**
 * Read HTML of a downloaded project without the parts that could run code. The
 * result has to be inserted as nodes, because text would be parsed differently.
 */
export const passiveMarkup = (html: string) => {
  // Nothing loads or runs in a document without a window.
  const inert = document.implementation.createHTMLDocument("");
  const template = inert.createElement("template");
  template.innerHTML = html;
  clean(template.content);
  return document.importNode(template.content, true);
};
