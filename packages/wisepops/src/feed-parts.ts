import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";
import { accountMarkup } from "@ownside/widget/markup";
import { safeLink } from "@ownside/widget/urls";

import type { Price } from "./feed-model.js";
import { hostOf, imageHost } from "./site.js";

const namespace = "http://www.w3.org/2000/svg";
const drawings = {
  arrow: "m9 5 7 7-7 7",
  back: "m11 5-7 7 7 7M4 12h15",
  bag: "M4 8h16l-1.500 12h-13zM8.500 8a3.500 3.500 0 0 1 7 0",
  bell: "M6 16V10a6 6 0 0 1 12 0v6l1.500 2h-15zM10 20h4",
  cross: "M6 6l12 12M18 6 6 18",
} as const;
export const drawing = (name: keyof typeof drawings, className?: string) => {
  const svg = document.createElementNS(namespace, "svg");
  const path = document.createElementNS(namespace, "path");
  const attributes = {
    "aria-hidden": "true",
    fill: "none",
    stroke: "currentColor",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "stroke-width": "2",
    viewBox: "0 0 24 24",
  };
  for (const [key, value] of Object.entries(attributes)) {
    svg.setAttribute(key, value);
  }
  if (className) {
    svg.setAttribute("class", className);
  }
  path.setAttribute("d", drawings[name]);
  svg.append(path);
  return svg;
};

const isAddress = (path: string) => /^(?:data:|https?:\/\/)/u.test(path);
/** Uploaded pictures are paths on the image service of Wisepops. */
export const pictureAddress = (path: string) =>
  isAddress(path)
    ? path
    : `${imageHost}/cdn-cgi/image/format=auto%2Cquality=80/${path}`;
export const picture = (className: string, address: string, alt: string) => {
  const image = element("img", { alt, class: className, loading: "lazy" });
  // An image address cannot run code, whatever protocol it has.
  image.src = address;
  return image;
};

/** Show text that the account formatted with HTML. */
export const rich = <Tag extends "h3" | "p" | "span">(
  tag: Tag,
  className: string,
  html: string
) => {
  const node = element(tag, { class: `${className} rich-text` });
  node.append(accountMarkup(html));
  return node;
};
export const plainText = (html: string) =>
  new DOMParser().parseFromString(html, "text/html").body.textContent;
const breaks = /<br\s*\/?>|<\/(?:p|div|li|h[1-6])>/giu;
/** The text of formatted HTML on one line, for screen readers. */
export const spokenText = (html: string) =>
  plainText(html.replaceAll(breaks, " ")).replaceAll(/\s+/gu, " ").trim();

interface ButtonOptions {
  disabled?: boolean;
  label?: string;
  type?: "button" | "submit";
  variant?: "primary" | "secondary";
}
export const button = (
  text: Child,
  {
    disabled = false,
    label,
    type = "button",
    variant = "primary",
  }: ButtonOptions = {},
  onClick?: (event: MouseEvent) => void
) => {
  const node = element(
    "button",
    {
      "aria-label": label,
      class: `button button--${variant}${disabled ? " button--disabled" : ""}`,
      disabled,
      type,
    },
    text
  );
  if (onClick) {
    node.addEventListener("click", onClick);
  }
  return node;
};
/** A button that only has a drawing. */
export const symbolButton = (
  name: keyof typeof drawings,
  { className, label }: { className: string; label: string },
  onClick: () => void
) => {
  const node = element(
    "button",
    { "aria-label": label, class: className, type: "button" },
    drawing(name, name === "back" ? "back-button__icon" : undefined)
  );
  node.addEventListener("click", onClick);
  return node;
};

export const openLink = (link: string, target: string) => {
  if (!safeLink(link)) {
    return;
  }
  if (target === "_blank") {
    window.open(link, "_blank", "noopener,noreferrer");
  } else {
    location.href = link;
  }
};
export const formatPrice = ({ amount, currency }: Price) => {
  const value = Number(amount);
  return Number.isNaN(value)
    ? String(amount)
    : new Intl.NumberFormat(hostOf(window).Shopify?.locale, {
        currency,
        style: "currency",
      }).format(value);
};
