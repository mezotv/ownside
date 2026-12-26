import { accountMarkup } from "@ownside/widget/markup";

import type { Settings } from "./settings.js";

const frame = "px-embedded-frame";
const keptAttributes = new Set([
  "allow",
  "allowfullscreen",
  "class",
  "frameborder",
  "height",
  "id",
  "loading",
  "style",
  "title",
  "width",
]);
/** Videos are framed pages of other sites. Only secure addresses are kept. */
const restoreFrames = (root: DocumentFragment) => {
  for (const place of root.querySelectorAll(frame)) {
    const source = place.getAttribute("src") ?? "";
    const isSecure = source.startsWith("https:") || source.startsWith("//");
    if (!isSecure) {
      place.remove();
      continue;
    }
    const element = document.createElement("iframe");
    for (const { name, value } of place.attributes) {
      if (keptAttributes.has(name)) {
        element.setAttribute(name, value);
      }
    }
    element.src = source;
    place.replaceWith(element);
  }
};

/** Read HTML that the account wrote. Scripts and event handlers are left out. */
export const contentOf = (html: string, settings: Settings) => {
  const marked = html.replaceAll(
    /<(?<end>\/?)iframe(?=[\s/>])/giu,
    `<$<end>${frame}`
  );
  const root = accountMarkup(marked);
  restoreFrames(root);
  const nonce = settings.text("cssNonce");
  if (nonce) {
    for (const style of root.querySelectorAll("style")) {
      style.setAttribute("nonce", nonce);
    }
  }
  return root;
};

const storage = "https://storage.googleapis.com";
/** Load the files of an engagement through a proxy, when the account has one. */
export const proxied = (text: string, settings: Settings) => {
  const proxy = settings.text("storageProxyDomain");
  return proxy ? text.replaceAll(storage, proxy) : text;
};
