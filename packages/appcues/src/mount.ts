import { textOf } from "@ownside/core/values";

import { node, styleDocument } from "./nodes.js";
import type { Site } from "./settings.js";
import { pageSheet } from "./sheets.js";

/** Add content to the page, in the element that the site chose or the body. */
export const mount = (site: Site, ...content: Element[]) => {
  const selector = textOf(site.page().customContainer);
  const parent =
    (selector ? document.querySelector(selector) : null) ?? document.body;
  const holder = node("div", { class: "appcues" }, ...content);
  parent.append(holder);
  return holder;
};

/** Style the parts that live in the page itself. */
export const styleMounts = (signal: AbortSignal) => {
  const undo = styleDocument(document, [pageSheet]);
  signal.addEventListener("abort", undo, { once: true });
};
