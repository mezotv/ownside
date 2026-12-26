import { textOf, isFields } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import { safeMedia } from "@ownside/widget/urls";

const loads = /url\(|image-set\(|image\(|expression\(/iu;

/** Apply the styles that the site set for one part. They cannot load anything. */
export const decorate = <Node extends HTMLElement>(node: Node, css: Value) => {
  if (isFields(css)) {
    for (const [name, value] of Object.entries(css)) {
      const text = textOf(value);
      if (text && !loads.test(text)) {
        node.style.setProperty(name, text, "important");
      }
    }
  }
  return node;
};

export const image = (address: string, alt: string, className: string) => {
  const node = element("img", { alt, class: className });
  const source = address.startsWith("data:image")
    ? address
    : safeMedia(address);
  if (source) {
    node.src = source;
  }
  return node;
};
