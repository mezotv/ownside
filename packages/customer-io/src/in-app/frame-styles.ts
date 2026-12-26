import type { Display } from "./display.js";

const fullWidthBelow = (limit: number, { width }: Display, rule: string) =>
  `@media (max-width: ${Math.max(limit, width)}px) { ${rule} }`;

/** Styles of a message that covers the page. */
export const modalStyles = (display: Display, scheme: string) => `
#gist-overlay {
  background-color: ${display.overlayColor};
  inset: 0;
  position: fixed;
  visibility: hidden;
  z-index: 9999999998;
}
#gist-overlay.gist-visible { visibility: visible; }
.gist-message {
  border: 0;
  color-scheme: ${scheme};
  left: 50%;
  opacity: 0;
  position: absolute;
  transform: translateX(-50%);
  transition: height 0.1s ease-in-out, opacity 0.3s ease-in-out;
  width: ${display.width}px;
  z-index: 9999999999;
}
.gist-message.gist-top { top: 0; }
.gist-message.gist-bottom { bottom: 0; }
.gist-message.gist-center { top: 50%; transform: translate(-50%, -50%); }
.gist-message.gist-visible { opacity: 1; pointer-events: auto; }
${fullWidthBelow(600, display, ".gist-message { width: 100%; }")}`;

/** Styles of a message inside the page or at one of its edges. */
export const inlineStyles = (id: string, display: Display, scheme: string) => `
[id^="x-gist-floating-"] { position: fixed; z-index: 1000000; }
[id^="x-gist-floating-top"] { top: 0; }
[id^="x-gist-floating-bottom"] { bottom: 0; }
#x-gist-top, #x-gist-bottom, #x-gist-floating-top, #x-gist-floating-bottom {
  left: 50%;
  transform: translateX(-50%);
}
#x-gist-floating-top-right, #x-gist-floating-bottom-right { right: 0; }
[id^="x-gist-"].${id} { transition: height 0.1s ease-in-out; }
#gist-embed, #gist-embed-container {
  height: 100%;
  position: relative;
  width: 100%;
}
.${id} .gist-frame {
  border: 0;
  color-scheme: ${scheme};
  height: 100%;
  width: 100%;
}
${fullWidthBelow(800, display, `[id^="x-gist-"].${id} { width: 100% !important; }`)}`;

/** Styles of a tooltip. Two borders of the arrow stay transparent. */
export const tooltipStyles = (id: string, display: Display, scheme: string) => {
  const plain = `var(--gist-tooltip-arrow-color, ${display.arrowColor})`;
  const arrow = `#${id} .gist-tooltip-arrow`;
  return `
#${id} .gist-tooltip-outer { position: absolute; }
#${id} .gist-tooltip-container {
  --gist-tooltip-arrow-fill: ${plain};
  filter: drop-shadow(var(--gist-tooltip-shadow));
  opacity: 0;
  position: relative;
  transition: opacity 0.3s ease-in-out;
  z-index: 9999999;
}
@supports (color: light-dark(#000, #fff)) {
  #${id} .gist-tooltip-container {
    --gist-tooltip-arrow-fill: light-dark(${plain}, var(--gist-tooltip-arrow-color-dark, ${plain}));
  }
}
#${id} .gist-tooltip-container.gist-visible { opacity: 1; }
#${id} .gist-tooltip-frame-clip { overflow: hidden; }
#${id} .gist-tooltip-frame {
  border: 0;
  color-scheme: ${scheme};
  display: block;
  transition: height 0.1s ease-in-out;
  width: ${display.width}px;
}
${arrow} {
  border: 10px solid transparent;
  height: 0;
  position: absolute;
  width: 0;
  z-index: 1;
}
${arrow}.gist-arrow-bottom {
  border-bottom-width: 0;
  border-top-color: var(--gist-tooltip-arrow-fill);
  top: 100%;
  transform: translateX(-50%);
}
${arrow}.gist-arrow-top {
  border-bottom-color: var(--gist-tooltip-arrow-fill);
  border-top-width: 0;
  bottom: 100%;
  transform: translateX(-50%);
}
${arrow}.gist-arrow-right {
  border-left-color: var(--gist-tooltip-arrow-fill);
  border-right-width: 0;
  left: 100%;
  transform: translateY(-50%);
}
${arrow}.gist-arrow-left {
  border-left-width: 0;
  border-right-color: var(--gist-tooltip-arrow-fill);
  right: 100%;
  transform: translateY(-50%);
}
${fullWidthBelow(600, display, `#${id} .gist-tooltip-frame { max-width: 100%; }`)}`;
};
