import { later } from "@ownside/core/client";

/** Whether an element takes up space and nothing around it hides it. */
export const isVisible = (element: HTMLElement) => {
  if (!element.isConnected || !element.clientWidth || !element.clientHeight) {
    return false;
  }
  let node: HTMLElement | null = element;
  while (node) {
    const style = getComputedStyle(node);
    if (
      (node === element && style.pointerEvents === "none") ||
      style.display === "none" ||
      style.visibility !== "visible" ||
      style.opacity === "0" ||
      style.contentVisibility === "hidden" ||
      node.hidden ||
      node.inert
    ) {
      return false;
    }
    node = node.parentElement;
  }
  const { height, width } = element.getBoundingClientRect();
  return width > 0 && height > 0;
};

/** Run a task on every frame until it returns true. */
export const eachFrame = (signal: AbortSignal, task: () => boolean) => {
  let frame = 0;
  const step = () => {
    if (!signal.aborted && !task()) {
      frame = requestAnimationFrame(step);
    }
  };
  signal.addEventListener("abort", () => cancelAnimationFrame(frame), {
    once: true,
  });
  step();
};

/** Wait until a frame can be seen. Give up if it is removed or shows another page. */
export const whenVisible = (
  signal: AbortSignal,
  frame: HTMLIFrameElement,
  task: () => void
) => {
  const { src } = frame;
  let wasConnected = false;
  eachFrame(signal, () => {
    if (frame.src !== src || (wasConnected && !frame.isConnected)) {
      return true;
    }
    wasConnected ||= frame.isConnected;
    const isShown = isVisible(frame);
    if (isShown) {
      task();
    }
    return isShown;
  });
};

/** Run a task after the browser has painted. */
export const afterPaint = (signal: AbortSignal, task: () => void) => {
  let count = 0;
  eachFrame(signal, () => {
    count += 1;
    if (count > 2) {
      later(signal, 0, task);
    }
    return count > 2;
  });
};
