import { element, iconButton } from "./dom.js";
import type { WidgetHost } from "./host.js";

export interface BannerOptions {
  label: string;
  position?: "top" | "bottom";
  closeLabel?: string;
  dismissible?: boolean;
  /** Add page padding so the banner covers no content. Removed on close. */
  pushPage?: boolean;
  onDismiss?: () => void;
}

type Side = "padding-bottom" | "padding-top";
interface Reserve {
  /** The page's own padding, before any banner. */
  base: string;
  heights: Map<HTMLElement, number>;
  previous: string;
  /** "important" when the page marked its padding so. */
  priority: string;
  side: Side;
  style: CSSStyleDeclaration;
  /** What the banners wrote. Another value belongs to the page. */
  written: string;
}
/** Banners on the same side share one padding, so they can close in any order. */
const reserves = new Map<Side, Reserve>();

const isOurs = ({ priority, side, style, written }: Reserve) =>
  style.getPropertyValue(side) === written &&
  style.getPropertyPriority(side) === priority;
const applyReserve = (reserve: Reserve) => {
  const { base, heights, previous, priority, side, style } = reserve;
  // Leave the value alone if the page changed it while a banner was open.
  if (!isOurs(reserve)) {
    return;
  }
  let total = 0;
  for (const height of heights.values()) {
    total += height;
  }
  const value = heights.size ? `calc(${base} + ${total}px)` : previous;
  style.setProperty(side, value, priority);
  reserve.written = style.getPropertyValue(side);
};
const reserveFor = (side: Side) => {
  const { style } = document.body;
  const current = reserves.get(side);
  if (current?.heights.size && current.style === style && isOurs(current)) {
    return current;
  }
  const previous = style.getPropertyValue(side);
  const reserve: Reserve = {
    base: getComputedStyle(document.body).getPropertyValue(side) || "0px",
    heights: new Map(),
    previous,
    priority: style.getPropertyPriority(side),
    side,
    style,
    written: previous,
  };
  reserves.set(side, reserve);
  return reserve;
};
/** Keep page padding as high as the banner until the returned function runs. */
const pushPage = (node: HTMLElement, side: Side) => {
  const reserve = reserveFor(side);
  const measure = () => {
    if (reserve.heights.get(node) !== node.offsetHeight) {
      reserve.heights.set(node, node.offsetHeight);
      applyReserve(reserve);
    }
  };
  measure();
  // Text wraps onto more lines when the window gets narrower.
  const observer = new ResizeObserver(measure);
  observer.observe(node);
  return () => {
    observer.disconnect();
    reserve.heights.delete(node);
    applyReserve(reserve);
  };
};

export const openBanner = (
  host: WidgetHost,
  content: Node,
  options: BannerOptions
) => {
  const { dismissible = true, position = "top" } = options;
  const node = element(
    "div",
    {
      "aria-label": options.label,
      class: `banner surface enter ${position}`,
      role: "region",
    },
    element("div", { class: "content" }, content)
  );
  let open = true;
  let restorePage: (() => void) | undefined;
  const dispose = () => {
    if (open) {
      open = false;
      node.remove();
      restorePage?.();
    }
  };
  const dismiss = () => {
    if (open) {
      dispose();
      options.onDismiss?.();
    }
  };
  if (dismissible) {
    const close = iconButton(
      "close",
      options.closeLabel ?? "Close",
      "icon dismiss"
    );
    close.addEventListener("click", dismiss);
    node.append(close);
  }
  host.root.append(node);
  if (options.pushPage) {
    restorePage = pushPage(
      node,
      position === "top" ? "padding-top" : "padding-bottom"
    );
  }
  return { dismiss, dispose, element: node };
};
