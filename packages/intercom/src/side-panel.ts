import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import type { Chat } from "@ownside/widget/chat";
import { element } from "@ownside/widget/dom";

import type { Services } from "./services.js";

const size = { gap: 8, maximum: 1064, minimum: 440, usual: 464 };
/** The page keeps at least this width beside the panel. */
const pageMinimum = 600;
const keyStep = 16;
const keyPause = 500;
/** Drag past the smallest width, by a third of it, to close the panel. */
const closeDistance = size.minimum / 3;
const variable = "--intercom-side-panel-width";
const pageClass = "ownside-intercom-side-panel";
const pageStyles = `
html.${pageClass}>body{margin-inline-end:var(${variable})!important;transition:margin .3s}
@media (prefers-reduced-motion:reduce){html.${pageClass}>body{transition:none}}
`;
export type SidePanelMode = "overlay" | "push";

const pageWidth = () => document.documentElement.clientWidth;

/** A panel along the side of the window. It moves the page aside or covers it. */
export const createSidePanel = (
  { emit, labels, metrics, session, signal }: Services,
  requestClose: () => void
) => {
  let width = size.usual;
  let mode: SidePanelMode = "push";
  let host: HTMLElement | undefined;
  let open = false;
  let sheet: CSSStyleSheet | undefined;
  let last = "";
  let state: Fields | undefined;

  const largest = () =>
    Math.max(
      size.minimum,
      Math.min(
        size.maximum,
        Math.floor((pageWidth() * 2) / 3),
        mode === "push" ? pageWidth() - pageMinimum : Infinity
      )
    );
  const limited = (wanted: number) =>
    Math.round(Math.min(Math.max(wanted, size.minimum), largest()));

  const draw = () => {
    host?.style.setProperty("--panel-width", `${width - size.gap}px`);
    const root = document.documentElement;
    if (!open || mode === "overlay") {
      root.classList.remove(pageClass);
      root.style.removeProperty(variable);
      return;
    }
    if (!sheet) {
      sheet = new CSSStyleSheet();
      sheet.replaceSync(pageStyles);
      document.adoptedStyleSheets.push(sheet);
    }
    root.style.setProperty(variable, `${width + size.gap}px`);
    root.classList.add(pageClass);
  };
  const tell = () => {
    // oxlint-disable-next-line sort-keys -- The page receives the fields in this order.
    const next = {
      open,
      width: open && mode === "push" ? width + size.gap : 0,
      mode,
    };
    const key = JSON.stringify(next);
    if (key !== last) {
      last = key;
      state = next;
      emit("side-panel", next);
    }
  };
  const directionOf = (from: number, method: string) => {
    if (method === "double_click") {
      return "reset";
    }
    return width > from ? "wider" : "narrower";
  };
  const report = (method: string, from: number) => {
    if (width !== from) {
      metrics.add(
        [
          "resized",
          "side_panel",
          "messenger",
          `${method}:${directionOf(from, method)}`,
        ],
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        {
          start_width: from,
          end_width: width,
          viewport_width: pageWidth(),
          mode,
        }
      );
    }
  };
  const resize = (wanted: number) => {
    width = limited(wanted);
    draw();
    tell();
  };

  const createHandle = () => {
    const handle = element("div", {
      "aria-label": labels.resize,
      "aria-orientation": "vertical",
      class: "resizer",
      role: "separator",
      tabindex: 0,
    });
    let typedFrom: number | undefined;
    let cancel: (() => void) | undefined;
    const keys = new Map([
      ["ArrowLeft", () => width + keyStep],
      ["ArrowRight", () => width - keyStep],
      ["End", largest],
      ["Home", () => size.minimum],
    ]);
    handle.addEventListener("keydown", (event) => {
      const wanted = keys.get(event.key);
      if (!wanted) {
        return;
      }
      event.preventDefault();
      typedFrom ??= width;
      resize(wanted());
      cancel?.();
      cancel = later(signal, keyPause, () => {
        const from = typedFrom ?? width;
        typedFrom = undefined;
        report("keyboard", from);
      });
    });
    handle.addEventListener("dblclick", () => {
      const from = width;
      resize(size.usual);
      report("double_click", from);
    });
    let drag: { from: number; pointer: number; start: number } | undefined;
    let wanted = 0;
    handle.addEventListener("pointerdown", (event) => {
      if (event.button === 0 && !drag) {
        event.preventDefault();
        handle.setPointerCapture(event.pointerId);
        drag = { from: width, pointer: event.pointerId, start: event.clientX };
        wanted = width;
      }
    });
    handle.addEventListener("pointermove", (event) => {
      if (drag?.pointer === event.pointerId) {
        wanted = drag.from + drag.start - event.clientX;
        width = limited(wanted);
        draw();
      }
    });
    const release = (event: PointerEvent) => {
      if (drag?.pointer !== event.pointerId) {
        return;
      }
      const { from } = drag;
      drag = undefined;
      if (size.minimum - wanted > closeDistance) {
        width = from;
        requestClose();
        return;
      }
      tell();
      report("drag", from);
    };
    handle.addEventListener("pointerup", release);
    handle.addEventListener("pointercancel", release);
    return handle;
  };

  signal.addEventListener(
    "abort",
    () => {
      open = false;
      if (!sheet) {
        return;
      }
      draw();
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
        (item) => item !== sheet
      );
    },
    { once: true }
  );
  return {
    /** Put the resize handle on a new window. */
    attach({ host: next }: Chat) {
      host = next.element;
      next.root.querySelector(".panel")?.prepend(createHandle());
      draw();
    },
    setOpen(next: boolean) {
      if (next && !open) {
        const { side_panel_behavior: behavior } = session.state.settings;
        mode =
          behavior === "overlay" || pageWidth() - width < pageMinimum
            ? "overlay"
            : "push";
      }
      open = next;
      draw();
      tell();
    },
    /** What the page hears when it starts to listen. */
    get state() {
      return open ? state : undefined;
    },
  };
};

export type SidePanel = ReturnType<typeof createSidePanel>;
