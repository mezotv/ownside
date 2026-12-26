import type { Fields } from "@ownside/core/values";
import { fieldsOf } from "@ownside/core/values";
import { sanitizeHtml } from "@ownside/widget/rich-text";

import { paint, paintText, size } from "./theme.js";

/** The text styles that Klaviyo's editor writes. None of them can load a file. */
const kept = [
  "background-color",
  "color",
  "font-family",
  "font-size",
  "font-style",
  "font-weight",
  "letter-spacing",
  "line-height",
  "margin-bottom",
  "text-align",
  "text-decoration",
];
const styled =
  "a,div,em,h1,h2,h3,h4,h5,h6,i,b,li,ol,p,s,span,strong,sub,sup,u,ul";

/** Copy text from the account without scripts, and keep the colors and sizes it sets. */
export const renderRich = (html: string, theme: Fields) => {
  const fragment = sanitizeHtml(html, true);
  const source = new DOMParser().parseFromString(html, "text/html");
  for (const node of source.querySelectorAll(
    "base,button,embed,form,iframe,input,link,math,meta,noscript,object,script,select,style,svg,template,textarea,title"
  )) {
    node.remove();
  }
  const originals = source.body.querySelectorAll<HTMLElement>(styled);
  const copies = [...fragment.querySelectorAll<HTMLElement>(styled)];
  // Links without a safe address lose their element, so the lists can differ.
  const usable = [...originals].filter(
    (node) => node.localName !== "a" || node.hasAttribute("href")
  );
  const isAligned =
    usable.length === copies.length &&
    usable.every((node, index) => node.localName === copies[index]?.localName);
  const styles = fieldsOf(theme.richTextStyles);
  for (const [index, copy] of copies.entries()) {
    if (/^h[1-6]$/u.test(copy.localName)) {
      paintText(copy, styles[copy.localName]);
    }
    if (copy.localName === "a") {
      const link = fieldsOf(styles.link);
      paint(copy, { color: link.color, "text-decoration": link.decoration });
    }
    const from = isAligned ? usable[index]?.style : undefined;
    if (from) {
      paint(
        copy,
        Object.fromEntries(
          kept.map((name) => [name, from.getPropertyValue(name)])
        )
      );
    }
  }
  return fragment;
};

export const paintRich = (node: HTMLElement, theme: Fields) => {
  const text = fieldsOf(fieldsOf(theme.richTextStyles).body);
  paintText(node, text);
  paint(node, { "--kl-paragraph": size(text.bottomMargin) });
};
