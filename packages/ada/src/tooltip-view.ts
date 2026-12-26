import { element } from "@ownside/widget/dom";
import type { Scope } from "@ownside/widget/scope";

const delay = 600;

/** Show the name of an icon button while the pointer or the keyboard is on it. */
export const createTooltip = (root: ShadowRoot, scope: Scope) => {
  const node = element("div", { class: "tooltip-text", role: "tooltip" });
  let owner: HTMLElement | undefined;
  let stop: (() => boolean) | undefined;
  const hide = () => {
    stop?.();
    stop = undefined;
    owner = undefined;
    node.remove();
  };
  const show = (target: HTMLElement) => {
    hide();
    const text = target.getAttribute("aria-label");
    if (!text || !target.isConnected) {
      return;
    }
    owner = target;
    node.textContent = text;
    root.append(node);
    const place = target.getBoundingClientRect();
    const frame = root.host.getBoundingClientRect();
    const { offsetWidth: width } = node;
    const wanted = place.left - frame.left + (place.width - width) / 2;
    const left = Math.max(4, Math.min(wanted, frame.width - width - 4));
    const below = place.bottom - frame.top + 6;
    const fits = below + node.offsetHeight < frame.height;
    node.style.left = `${left}px`;
    node.style.top = `${fits ? below : place.top - frame.top - node.offsetHeight - 6}px`;
  };
  scope.add(hide);
  return {
    hide,
    watch<Target extends HTMLElement>(target: Target) {
      // The pointer has to move. A button that appears below it says nothing.
      target.addEventListener("pointermove", (event) => {
        if (event.pointerType === "mouse" && !stop && owner !== target) {
          stop = scope.timeout(() => show(target), delay);
        }
      });
      target.addEventListener("focus", () => {
        if (target.matches(":focus-visible")) {
          show(target);
        }
      });
      const leave = () => {
        stop?.();
        stop = undefined;
        if (owner === target) {
          hide();
        }
      };
      for (const name of ["blur", "click", "pointerleave"]) {
        target.addEventListener(name, leave);
      }
      return target;
    },
  };
};
export type Tooltip = ReturnType<typeof createTooltip>;
