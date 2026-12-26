import { element, iconButton } from "./dom.js";
import type { WidgetHost } from "./host.js";
import { placeBeside } from "./placement.js";
import type { Side } from "./placement.js";
import { createScope } from "./scope.js";

export interface TooltipOptions {
  label: string;
  side?: Side;
  closeLabel?: string;
  width?: number;
  /** Show a close button and accept Escape. */
  dismissible?: boolean;
  onDismiss?: () => void;
  /** The page removed the anchor element. */
  onAnchorLost?: () => void;
}

const placeArrow = (arrow: HTMLElement, side: Side, offset: number) => {
  const vertical = side === "top" || side === "bottom";
  const edge = { bottom: "top", left: "right", right: "left", top: "bottom" };
  arrow.style.cssText = "";
  arrow.style.setProperty(vertical ? "left" : "top", `${offset - 5}px`);
  arrow.style.setProperty(edge[side], "-6px");
  const turn = { bottom: 225, left: -45, right: 135, top: 45 };
  arrow.style.transform = `rotate(${turn[side]}deg)`;
};

/** Attach a labelled tooltip to a page element and follow its position. */
export const openTooltip = (
  host: WidgetHost,
  anchor: Element,
  content: Node,
  options: TooltipOptions
) => {
  const scope = createScope();
  const arrow = element("span", { "aria-hidden": "true", class: "arrow" });
  const node = element(
    "div",
    {
      "aria-label": options.label,
      class: "tooltip surface enter",
      role: "dialog",
      tabindex: -1,
    },
    content,
    arrow
  );
  if (options.width) {
    node.style.setProperty("--ownside-width", `${options.width}px`);
  }
  const dismiss = () => {
    if (scope.active) {
      scope.dispose();
      options.onDismiss?.();
    }
  };
  if (options.dismissible) {
    const close = iconButton(
      "close",
      options.closeLabel ?? "Close",
      "icon dismiss"
    );
    close.addEventListener("click", dismiss);
    node.append(close);
    scope.listen(document, "keydown", (event) => {
      if (event.key === "Escape") {
        dismiss();
      }
    });
  }
  host.root.append(node);
  scope.add(() => node.remove());
  let frame = 0;
  const update = () => {
    frame = 0;
    if (!scope.active) {
      return;
    }
    if (!anchor.isConnected) {
      scope.dispose();
      options.onAnchorLost?.();
      return;
    }
    const place = placeBeside(
      anchor.getBoundingClientRect(),
      { height: node.offsetHeight, width: node.offsetWidth },
      { height: innerHeight, width: innerWidth },
      options.side ?? "bottom"
    );
    node.style.transform = `translate(${place.left}px, ${place.top}px)`;
    node.dataset.side = place.side;
    placeArrow(arrow, place.side, place.arrow);
  };
  const schedule = () => {
    frame ||= requestAnimationFrame(update);
  };
  scope.add(() => cancelAnimationFrame(frame));
  scope.listen(window, "resize", schedule, { passive: true });
  scope.listen(document, "scroll", schedule, { capture: true, passive: true });
  const sizes = new ResizeObserver(schedule);
  sizes.observe(anchor);
  sizes.observe(node);
  scope.add(() => sizes.disconnect());
  const changes = new MutationObserver(schedule);
  changes.observe(document.documentElement, { childList: true, subtree: true });
  scope.add(() => changes.disconnect());
  update();
  return { dismiss, dispose: scope.dispose, element: node, update };
};
