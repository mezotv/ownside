import { addStyle, node } from "./dom.js";

const prefix = "hs-web-interactives";
const hidden = "visibility:hidden";
const shown = "pointer-events:auto!important;visibility:visible!important";
const sides = {
  BOTTOM_LEFT: "bottom:10px;left:10px",
  BOTTOM_RIGHT: "bottom:10px;right:10px",
  TOP_LEFT: "left:10px;top:10px",
  TOP_RIGHT: "right:10px;top:10px",
};
const css = `
.hs-cta-layer{backface-visibility:hidden;background:transparent;display:block;height:0;left:0;margin:0;overflow:visible;padding:0;pointer-events:none;position:fixed;transform-style:preserve-3d;width:100%}
#${prefix}-top-anchor{height:100%;top:0;z-index:9999}
#${prefix}-bottom-anchor{bottom:0;z-index:9998}
.hs-cta-corner{position:fixed;z-index:9989}
#${prefix}-floating-top-left-anchor{left:0;top:0}
#${prefix}-floating-top-right-anchor{right:0;top:0}
#${prefix}-floating-bottom-left-anchor{bottom:0;left:0}
#${prefix}-floating-bottom-right-anchor{bottom:0;right:0}
#${prefix}-top-push-anchor{display:none;overflow:hidden;position:relative}
#${prefix}-top-push-anchor.hs-cta-open{display:block}
#hs-interactives-modal-overlay{background:rgba(0,0,0,.7);height:101vh;opacity:0;pointer-events:none;position:absolute;width:101vw;z-index:-1}
#hs-interactives-modal-overlay.hs-cta-open{cursor:pointer;opacity:.8;pointer-events:all;visibility:visible;z-index:99998}
.hs-cta-still{overflow:hidden}
.hs-cta-frame{background:transparent!important;border:none;box-sizing:border-box!important;display:block!important;height:100%!important;margin:0;max-height:none!important;max-width:100%!important;min-height:0!important;min-width:100%!important;padding:0!important;position:static!important;width:1px!important}
.hs-cta-modal{left:50%;max-height:95%;max-width:95%;pointer-events:none;position:absolute;top:50%;transform:translate(-50%,-50%) translateY(100vh);${hidden};z-index:99999}
.hs-cta-modal.hs-cta-open{${shown};transform:translate(-50%,-50%);transition:transform .75s cubic-bezier(.22,1.1,.36,1)}
.hs-cta-modal.hs-cta-pressed{transition:opacity .3s ease-in}
.hs-cta-banner{max-height:95%;position:fixed;${hidden};width:100%;z-index:9999}
.hs-cta-banner.hs-cta-BOTTOM{bottom:0}
.hs-cta-banner.hs-cta-open{max-height:95vh!important;${shown};transition:max-height 1s ease-in}
.hs-cta-floating{${hidden}}
.hs-cta-floating.hs-cta-open{visibility:visible!important}
.hs-cta-slide{max-height:95vh!important;max-width:95%;position:fixed;transition:transform 1s cubic-bezier(.22,1.05,.36,1);${hidden};width:100%;z-index:9999}
.hs-cta-slide.hs-cta-open{${shown};transform:none!important}
${Object.entries(sides)
  .map(([side, place]) => `.hs-cta-slide.hs-cta-${side}{${place}}`)
  .join("\n")}
.hs-cta-calm{transition:none!important}
.hs-cta-cursor{cursor:pointer}
@media (prefers-reduced-motion:reduce){.hs-cta-modal,.hs-cta-slide,.hs-cta-banner{transition:none!important}}
`;

/** Add the elements that hold every overlay, until the signal aborts. */
export const createLayers = (signal: AbortSignal) => {
  addStyle(`${prefix}-style`, css, signal);
  const push = node("div", { id: `${prefix}-top-push-anchor` });
  const top = node("div", {
    class: "hs-cta-layer",
    id: `${prefix}-top-anchor`,
  });
  const bottom = node("div", {
    class: "hs-cta-layer",
    id: `${prefix}-bottom-anchor`,
  });
  const corner = (name: string) =>
    node("div", {
      class: "hs-cta-corner",
      id: `${prefix}-floating-${name}-anchor`,
    });
  const corners = new Map([
    ["TOP_LEFT", corner("top-left")],
    ["TOP_RIGHT", corner("top-right")],
    ["BOTTOM_LEFT", corner("bottom-left")],
    ["BOTTOM_RIGHT", corner("bottom-right")],
  ]);
  const floating = node(
    "div",
    { id: `${prefix}-floating-container` },
    ...corners.values()
  );
  const backdrop = node("div", { id: "hs-interactives-modal-overlay" });
  top.append(backdrop);
  document.body.prepend(push);
  document.body.append(top, bottom, floating);
  let shift: HTMLStyleElement | undefined;
  let isScrollLocked = false;
  const unpush = () => {
    push.classList.remove("hs-cta-open");
    document.body.classList.remove(`${prefix}-top-banner-open`);
    shift?.remove();
  };
  const hideBackdrop = () => {
    backdrop.classList.remove("hs-cta-open");
    document.body.classList.remove("hs-cta-still");
  };
  signal.addEventListener(
    "abort",
    () => {
      unpush();
      hideBackdrop();
      for (const element of [push, top, bottom, floating]) {
        element.remove();
      }
    },
    { once: true }
  );
  return {
    /** Put an overlay in the layer for its kind and position. */
    attach(element: HTMLElement, position: string, place: "corner" | "layer") {
      const layer = position.startsWith("BOTTOM") ? bottom : top;
      (place === "corner" ? corners.get(position) : layer)?.append(element);
    },
    backdrop,
    hideBackdrop,
    /** Keep modal dialogs from scrolling the page behind them. */
    lockScroll() {
      isScrollLocked = true;
    },
    /** Move the page down, so that a banner at the top covers nothing. */
    push(height: number) {
      push.style.height = `${height}px`;
      push.classList.add("hs-cta-open");
      document.body.classList.add(`${prefix}-top-banner-open`);
      shift?.remove();
      shift = node(
        "style",
        { id: `${prefix}-banner-style-element` },
        `.${prefix}-top-banner-open .hs-is-fixed-element{translate:0px ${height}px!important}`
      );
      document.head.append(shift);
    },
    setChatMargin(height: number) {
      const place = corners.get("BOTTOM_RIGHT");
      if (place) {
        place.style.marginBottom = `${height}px`;
      }
    },
    setPushHeight(height: number) {
      push.style.height = `${height}px`;
    },
    showBackdrop() {
      backdrop.classList.add("hs-cta-open");
      if (isScrollLocked) {
        document.body.classList.add("hs-cta-still");
      }
    },
    unpush,
  };
};
export type CtaLayers = ReturnType<typeof createLayers>;
