import { fieldsOf, numberOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import type { Scope } from "@ownside/widget/scope";

const pointOf = (value: Value) => {
  const point = fieldsOf(value);
  return { left: numberOf(point.x) ?? 0, top: numberOf(point.y) ?? 0 };
};

/** Show where the operator points, and act for the visitor when asked. */
export const createAssist = (scope: Scope) => {
  let pointer: HTMLElement | undefined;
  let stopScroll: (() => void) | undefined;
  const remove = () => {
    stopScroll?.();
    pointer?.remove();
    pointer = undefined;
  };
  scope.add(remove);
  const show = () => {
    if (!pointer) {
      pointer = document.createElement("div");
      pointer.setAttribute("aria-hidden", "true");
      pointer.dataset.ownsidePointer = "";
      Object.assign(pointer.style, {
        background: "#1970f0",
        border: "2px solid #fff",
        borderRadius: "50% 50% 50% 0",
        height: "16px",
        left: "0",
        pointerEvents: "none",
        position: "fixed",
        rotate: "90deg",
        top: "0",
        width: "16px",
        zIndex: "2147483647",
      });
      document.body.append(pointer);
    }
    return pointer;
  };
  return {
    click(data: Fields) {
      const { left, top } = pointOf(data.click);
      const target = document.elementFromPoint(left - 5, top);
      pointer?.animate?.(
        [{ scale: "1" }, { scale: "1.8" }, { scale: "1" }],
        800
      );
      target?.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          clientX: left,
          clientY: top,
          view: window,
        })
      );
    },
    mouse(data: Fields) {
      const { left, top } = pointOf(data.mouse);
      show().style.translate = `${left}px ${top}px`;
    },
    remove,
    scroll(data: Fields) {
      const goal = pointOf(data.scroll);
      const from = { left: window.scrollX, top: window.scrollY };
      const steps = 100;
      let step = 0;
      stopScroll?.();
      const stop = scope.interval(() => {
        step += 1;
        window.scrollTo(
          from.left + ((goal.left - from.left) * step) / steps,
          from.top + ((goal.top - from.top) * step) / steps
        );
        if (step >= steps) {
          stop();
        }
      }, 5);
      stopScroll = stop;
    },
    start: show,
  };
};
