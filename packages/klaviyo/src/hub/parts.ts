import type { Child } from "@ownside/widget/dom";
import { element } from "@ownside/widget/dom";

import { drawIcon } from "./icons.js";
import type { IconName } from "./icons.js";

type Size = "large" | "normal" | "small" | "tiny";
interface TextOptions {
  className?: string;
  id?: string | undefined;
}

const join = (...names: (string | false | undefined)[]) =>
  names.filter(Boolean).join(" ");

export const paragraph = (
  size: Size,
  children: Child | Child[],
  { className, id }: TextOptions = {}
) =>
  element(
    "p",
    { class: join("kl-hub-text kl-hub-p", `kl-hub-p-${size}`, className), id },
    ...[children].flat()
  );
export const inline = (
  size: Exclude<Size, "large">,
  children: Child | Child[],
  { className, id }: TextOptions = {}
) =>
  element(
    "span",
    {
      class: join(
        "kl-hub-text kl-hub-text-inline",
        `kl-hub-text-inline-${size}`,
        className
      ),
      id,
    },
    ...[children].flat()
  );
export const heading = (
  level: 1 | 2 | 3 | 4 | 5,
  children: Child | Child[],
  { className, id }: TextOptions = {}
) =>
  element(
    `h${level}`,
    {
      class: join("kl-hub-text kl-hub-heading", `kl-hub-h${level}`, className),
      id,
    },
    ...[children].flat()
  );
/** Text for screen readers only. */
export const hidden = (text: string, id?: string) =>
  element("span", { class: "k-hidden", id }, text);

/** A link to another site or page. */
export const link = (href: string, text: string) =>
  element(
    "a",
    {
      class: "kl-hub-link",
      href,
      rel: "noopener noreferrer",
      target: "_blank",
    },
    text
  );

export const box = (className: string, ...children: Child[]) =>
  element("div", { class: className }, ...children);
export const row = (gap: 4 | 8 | 12 | 16, ...children: Child[]) =>
  box(`k-row k-gap-${gap}`, ...children);
export const stack = (gap: 4 | 8 | 12 | 16 | 20 | 24, ...children: Child[]) =>
  box(`k-stack k-gap-${gap}`, ...children);

/** Write a safe address the way the merchant or the store does. */
export const keepAddress = (node: Element, address: string | undefined) => {
  if (
    address &&
    node.hasAttribute("href") &&
    URL.canParse(address, location.href) &&
    new URL(address, location.href).href === node.getAttribute("href")
  ) {
    node.setAttribute("href", address);
  }
};

export interface ButtonOptions {
  className?: string | undefined;
  disabled?: boolean;
  /** Makes the button a link. */
  href?: string | undefined;
  icon?: IconName | undefined;
  iconAfter?: IconName;
  isFull?: boolean;
  label?: string | undefined;
  /** Opens the link in a tab of its own. */
  opensTab?: boolean;
  onClick?: ((event: MouseEvent) => void) | undefined;
  size?: "normal" | "small" | "tiny";
  type?: "button" | "submit";
  variant?: "flat" | "primary" | "secondary" | "tertiary";
}

const iconSizes = { normal: 24, small: 20, tiny: 16 };

export const button = (
  text: string,
  {
    className,
    disabled = false,
    href,
    icon,
    iconAfter,
    isFull = false,
    label,
    onClick,
    opensTab = false,
    size = "normal",
    type = "button",
    variant = "primary",
  }: ButtonOptions = {}
) => {
  const classes = join(
    "kl-hub-button",
    `kl-hub-button-${variant}`,
    size !== "normal" && `k-${size}`,
    isFull && "k-full",
    className
  );
  const children = [
    icon && drawIcon(icon, iconSizes[size] - 4),
    element("span", {}, text),
    iconAfter && drawIcon(iconAfter, iconSizes[size] - 4),
  ].filter((child) => child !== undefined);
  const node =
    href === undefined
      ? element(
          "button",
          { "aria-label": label, class: classes, disabled, type },
          ...children
        )
      : element(
          "a",
          {
            "aria-label": label,
            class: classes,
            href,
            ...(opensTab && { rel: "noopener noreferrer", target: "_blank" }),
          },
          ...children
        );
  keepAddress(node, href);
  if (onClick) {
    node.addEventListener("click", (event) => {
      if (event instanceof MouseEvent) {
        onClick(event);
      }
    });
  }
  return node;
};

export const iconButton = (
  icon: IconName,
  label: string,
  onClick: (event: MouseEvent) => void,
  {
    className,
    isFilled = false,
    size = "normal",
  }: {
    className?: string;
    isFilled?: boolean;
    size?: "normal" | "small" | "tiny";
  } = {}
) => {
  const node = element(
    "button",
    {
      "aria-label": label,
      class: join(
        "kl-hub-button kl-hub-button-icon",
        size !== "normal" && `k-${size}`,
        className
      ),
      type: "button",
    },
    drawIcon(icon, iconSizes[size], isFilled)
  );
  node.addEventListener("click", onClick);
  return node;
};

/** A button that looks like what it holds. */
export const plainButton = (
  children: Child[],
  onClick: (event: MouseEvent) => void,
  { className, label }: { className?: string; label?: string } = {}
) => {
  const node = element(
    "button",
    {
      "aria-label": label,
      class: join("kl-hub-unstyled-button", className),
      type: "button",
    },
    ...children
  );
  node.addEventListener("click", onClick);
  return node;
};

/** A box with a border. With a click it works as a button. */
export const card = (
  children: Child[],
  {
    className,
    label,
    onClick,
  }: {
    className?: string | undefined;
    label?: string | undefined;
    onClick?: (() => void) | undefined;
  } = {}
) => {
  const node = element(
    "div",
    {
      "aria-label": label,
      class: join(
        "kl-hub-card kl-hub-surface-content",
        onClick && "kl-hub-card-button k-press",
        className
      ),
      role: onClick && "button",
      tabindex: onClick && 0,
    },
    ...children
  );
  if (onClick) {
    node.addEventListener("click", onClick);
    node.addEventListener("keydown", (event) => {
      if (
        event.target === node &&
        (event.key === "Enter" || event.key === " ")
      ) {
        event.preventDefault();
        onClick();
      }
    });
  }
  return node;
};

/** The title of a section. With a click it leads to all of its items. */
export const sectionHeader = (text: string, onClick?: () => void) => {
  const title = heading(4, text);
  return onClick
    ? plainButton([title, drawIcon("forward", 16)], onClick, {
        className: "k-section-head",
      })
    : title;
};

export const section = (name: string, children: Child[], label?: string) =>
  element(
    "section",
    {
      "aria-label": label,
      class: `kl-hub-summary-section kl-hub-summary-section__${name}`,
    },
    ...children
  );

export const emptyNote = (icon: IconName, text: string) =>
  box(
    "k-empty",
    box("k-disc", drawIcon(icon, 32, true)),
    paragraph("small", text)
  );

/** A page without anything to show. */
export const emptyPage = (
  icon: IconName | undefined,
  title: string,
  text: string | undefined,
  ...actions: Child[]
) =>
  box(
    "k-blank",
    icon ? box("k-disc k-secondary", drawIcon(icon, 32)) : undefined,
    box("", heading(4, title), text ? paragraph("small", text) : undefined),
    ...actions
  );

/** Grey shapes that stand in for something that loads. */
export const bone = (height: number, width = "100%") => {
  const node = element("span", { "aria-hidden": "true", class: "k-bone" });
  node.style.setProperty("height", `${height}px`);
  node.style.setProperty("width", width);
  return node;
};
export const cardBone = () => {
  const node = bone(120);
  node.style.setProperty(
    "border-radius",
    "var(--atlas-card-border-radius-small)"
  );
  return node;
};
export const spinner = () =>
  box(
    "k-row k-loading",
    element("span", { "aria-hidden": "true", class: "k-spinner" })
  );
/** Covers the page while it loads. */
export const cover = () => box("k-cover-all", spinner());

export const chip = (text: string, icon?: IconName) =>
  element(
    "span",
    { class: "kl-hub-chip" },
    icon ? drawIcon(icon, 20) : undefined,
    inline("small", text)
  );

/** Stands in for a picture that does not load. */
const grayTile = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="100%" height="100%" fill="rgba(0,0,0,.2)"/></svg>'
)}`;

export const picture = (
  source: string | undefined,
  alt: string,
  className: string
) => {
  const names = join("kl-hub-img", className);
  if (!source) {
    return element("span", { class: names });
  }
  const image = element("img", { alt, class: names, src: source });
  image.addEventListener(
    "error",
    () => {
      image.src = grayTile;
    },
    { once: true }
  );
  return image;
};

export const carousel = (children: Child[]) =>
  box("k-carousel k-bleed", ...children);

export const listItem = (
  children: Child[],
  onClick?: () => void,
  href?: string
) => {
  const node = href
    ? element(
        "a",
        {
          class: "kl-hub-list-item-button",
          href,
          rel: "noopener noreferrer",
          target: "_blank",
        },
        ...children
      )
    : element(
        "button",
        { class: "kl-hub-list-item-button", type: "button" },
        ...children
      );
  if (onClick) {
    node.addEventListener("click", onClick);
  }
  return element("li", { class: "kl-hub-list-item" }, node);
};
export const list = (items: Child[]) =>
  element("ul", { class: "kl-hub-list" }, ...items);

export const checkbox = (id: string, text: string, isChecked: boolean) => {
  const input = element("input", {
    checked: isChecked,
    class: "kl-hub-checkbox__input",
    id,
    type: "checkbox",
  });
  const node = box(
    "k-check",
    element("span", { class: "kl-hub-checkbox" }, input, drawIcon("check", 16)),
    inline("small", element("label", { class: "k-secondary", for: id }, text))
  );
  return { input, node };
};

/** A progress bar. */
export const meter = (share: number, label: string) => {
  const percent = Math.round(Math.min(1, Math.max(0, share)) * 100);
  const bar = element("span", {});
  bar.style.setProperty("width", `${percent}%`);
  return element(
    "div",
    {
      "aria-label": label,
      "aria-valuemax": 100,
      "aria-valuemin": 0,
      "aria-valuenow": percent,
      class: "k-meter",
      role: "progressbar",
    },
    bar
  );
};
