import { isText } from "@ownside/core/values";

import type { IconName } from "./icons.js";
import { icons } from "./icons.js";

export type Content = Node | string | undefined;
export type Attributes = Record<string, string | undefined>;
export interface ButtonOptions extends Attributes {
  icon?: IconName | undefined;
}
/** One child of a list. A child with a new key is made again. */
export interface Item {
  create: () => HTMLElement;
  key: string;
}
/** A part of the messenger that follows changes. */
export interface View {
  element: HTMLElement;
  update: () => void;
}

const svgNamespace = "http://www.w3.org/2000/svg";

/** Allow only addresses that cannot run code. */
export const safeUrl = (address: string | undefined) => {
  if (!isText(address) || !address.trim()) {
    return;
  }
  try {
    const { href, protocol } = new URL(address, location.href);
    return ["http:", "https:", "mailto:", "tel:"].includes(protocol)
      ? href
      : undefined;
  } catch {
    // The account may contain an address that is not valid.
  }
};

const setAttributes = (element: Element, attributes: Attributes) => {
  for (const [name, value] of Object.entries(attributes)) {
    if (value !== undefined) {
      element.setAttribute(name, value);
    }
  }
};

/** Build elements in the document of the messenger. Texts never become markup. */
export const createKit = (page: Document) => {
  const make = <Tag extends keyof HTMLElementTagNameMap>(
    tag: Tag,
    attributes: Attributes = {},
    ...content: Content[]
  ): HTMLElementTagNameMap[Tag] => {
    const element = page.createElement(tag);
    setAttributes(element, attributes);
    element.append(...content.filter((item) => item !== undefined));
    return element;
  };
  const icon = (name: IconName) => {
    const svg = page.createElementNS(svgNamespace, "svg");
    setAttributes(svg, { "aria-hidden": "true", viewBox: "0 0 24 24" });
    const path = page.createElementNS(svgNamespace, "path");
    path.setAttribute("d", icons[name]);
    svg.append(path);
    return svg;
  };
  return {
    /** A button with an icon only still has its label. Without a task it can submit a form. */
    button(
      label: string,
      onClick: ((event: MouseEvent) => void) | undefined,
      { icon: iconName, ...attributes }: ButtonOptions = {}
    ) {
      const isIconOnly = attributes.class?.split(" ").includes("icon");
      const element = make(
        "button",
        {
          type: "button",
          ...(isIconOnly && { "aria-label": label, title: label }),
          ...attributes,
        },
        iconName && icon(iconName),
        isIconOnly ? undefined : make("span", {}, label)
      );
      if (onClick) {
        element.addEventListener("click", onClick);
      }
      return element;
    },
    icon,
    /** A link that opens in a new tab, or its text when the address is not safe. */
    link(
      address: string | undefined,
      label: string,
      attributes: Attributes = {}
    ) {
      const url = safeUrl(address);
      return url === undefined
        ? make("span", {}, label)
        : make(
            "a",
            {
              href: url,
              rel: "noopener noreferrer",
              target: "_blank",
              ...attributes,
            },
            label
          );
    },
    make,
    page,
    picture(address: string | undefined, attributes: Attributes = {}) {
      const url = safeUrl(address);
      return url === undefined || url.startsWith("mailto:")
        ? undefined
        : make("img", { alt: "", src: url, ...attributes });
    },
  };
};
export type Kit = ReturnType<typeof createKit>;

/** Keep children whose key stays the same, so that focus and scroll positions stay too. */
export const createList = (parent: Element) => {
  let known = new Map<string, HTMLElement>();
  return (items: readonly Item[]) => {
    const next = new Map<string, HTMLElement>();
    for (const { create, key } of items) {
      next.set(key, known.get(key) ?? create());
    }
    for (const [key, node] of known) {
      if (!next.has(key)) {
        node.remove();
      }
    }
    let place = parent.firstElementChild;
    for (const node of next.values()) {
      if (node === place) {
        place = node.nextElementSibling;
      } else if (place) {
        place.before(node);
      } else {
        parent.append(node);
      }
    }
    known = next;
  };
};
