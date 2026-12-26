import { isPassiveAttribute } from "@ownside/widget/markup";

import type { OfferScript } from "./runtime.js";

const dropped = "base,embed,frame,frameset,meta[http-equiv],object";
const animated = "animate,animateMotion,animateTransform,set";

export type ScriptPart = Omit<OfferScript, "container">;

/** The nonce that lets this page's own style elements through its policy. */
export const pageNonce = () => {
  const element = document.querySelector<HTMLElement>("[nonce]");
  return element ? element.nonce || element.getAttribute("nonce") : null;
};

/**
 * Tell whether a change of this element can run code: text in an empty script
 * runs, and a new base address moves every later relative script.
 */
export const canRunCode = ({ localName }: Element) =>
  localName === "base" || localName === "script";

const scriptParts = (root: ParentNode): ScriptPart[] => {
  const scripts = [...root.querySelectorAll("script")];
  const inline = scripts
    .filter((script) => !script.getAttribute("src") && script.textContent)
    .map((script) => ({ code: script.textContent ?? "" }));
  const remote = scripts.flatMap((script) => {
    const src = script.getAttribute("src");
    return src ? [{ src }] : [];
  });
  return [...inline, ...remote];
};

/** Take out everything that could run code and return the scripts separately. */
export const cleanOffer = (
  root: ParentNode,
  keepsLink: (address: string) => boolean = () => false
): ScriptPart[] => {
  const scripts = scriptParts(root);
  for (const element of root.querySelectorAll(`script,${dropped}`)) {
    element.remove();
  }
  for (const element of root.querySelectorAll(animated)) {
    if (/href$/iu.test(element.getAttribute("attributeName") ?? "")) {
      element.remove();
    }
  }
  for (const element of root.querySelectorAll("*")) {
    const attributes = [...element.attributes];
    for (const { name, value } of attributes) {
      if (
        !isPassiveAttribute(name, value) &&
        !(name === "href" && keepsLink(value))
      ) {
        element.removeAttribute(name);
      }
    }
    if (element instanceof HTMLTemplateElement) {
      cleanOffer(element.content, keepsLink);
    }
  }
  return scripts;
};

const parse = (html: string) => {
  // Nothing loads or runs in a document without a window.
  const inert = document.implementation.createHTMLDocument("");
  const container = inert.createElement("div");
  container.innerHTML = html;
  return container;
};
export const readOffer = (html: string) => {
  const container = parse(html);
  const scripts = cleanOffer(container);
  const nonce = pageNonce();
  for (const style of container.querySelectorAll("style")) {
    if (nonce) {
      style.nonce = nonce;
    }
  }
  const nodes = [...container.childNodes].map((node) =>
    document.importNode(node, true)
  );
  return { nodes, scripts };
};

/** Only these elements of an offer make sense in the head of a page. */
export const offerHead = (html: string) =>
  [...parse(html).querySelectorAll("script,link,style")]
    .map((element) => element.outerHTML)
    .join("");
