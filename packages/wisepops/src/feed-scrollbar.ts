import { element } from "@ownside/widget/dom";
import { createScope } from "@ownside/widget/scope";

import { createDelay } from "./delay.js";

const smallest = 30;
const rest = 500;
const shown = "custom-scrollbar__thumb--visible";

/** Draw a scrollbar over a view that hides its own, while there is more to see. */
export const createScrollbar = (view: HTMLElement, parent: HTMLElement) => {
  const scope = createScope();
  const thumb = element("div", { class: "custom-scrollbar__thumb" });
  const bar = element("div", { class: "custom-scrollbar" }, thumb);
  let dragging = false;
  const delay = createDelay(scope);
  const travel = () => {
    const { clientHeight, scrollHeight } = view;
    const height = Math.max(clientHeight ** 2 / scrollHeight, smallest);
    return { height, room: clientHeight - height };
  };
  const place = () => {
    const { clientHeight, scrollHeight, scrollTop } = view;
    if (scrollHeight <= clientHeight) {
      bar.remove();
    } else {
      if (!bar.isConnected) {
        parent.append(bar);
      }
      const { height, room } = travel();
      thumb.style.height = `${height}px`;
      thumb.style.top = `${(scrollTop / (scrollHeight - clientHeight)) * room}px`;
    }
  };
  const reveal = () => {
    thumb.classList.add(shown);
    delay.set(() => {
      if (!dragging) {
        thumb.classList.remove(shown);
      }
    }, rest);
  };
  view.addEventListener("scroll", () => {
    place();
    reveal();
  });
  thumb.addEventListener("mousedown", (event) => {
    event.preventDefault();
    const from = { scroll: view.scrollTop, y: event.clientY };
    const drag = createScope();
    const release = scope.add(drag.dispose);
    dragging = true;
    bar.classList.add("custom-scrollbar--dragging");
    drag.listen(document, "mousemove", ({ clientY }) => {
      const { scrollHeight, clientHeight } = view;
      const share = (clientY - from.y) / travel().room;
      view.scrollTop = from.scroll + share * (scrollHeight - clientHeight);
    });
    drag.listen(document, "mouseup", () => {
      dragging = false;
      bar.classList.remove("custom-scrollbar--dragging");
      reveal();
      release();
    });
  });
  const observer = new ResizeObserver(place);
  observer.observe(view);
  scope.add(() => observer.disconnect());
  scope.add(() => bar.remove());
  return { dispose: scope.dispose };
};
export type Scrollbar = ReturnType<typeof createScrollbar>;
