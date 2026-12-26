const chat = "#hubspot-messages-iframe-container";
const shadow = `${chat} .hs-shadow-container`;
const filled =
  "top:0!important;right:0!important;bottom:0!important;left:0!important;width:100%!important;height:100%!important";

export const chatNames = {
  box: "hubspot-messages-iframe-container",
  frame: "hubspot-conversations-iframe",
  inlineBox: "hubspot-conversations-inline-parent",
  inlineFrame: "hubspot-conversations-inline-iframe",
  isExpanded: "hs-messages-lightbox-expanded",
  isFullscreen: "hs-messages-fullscreen",
  isMobile: "hs-messages-mobile",
  isOpen: "hs-messages-widget-open",
  noPrint: "hs-widget-hide-on-print",
  shadow: "hs-shadow-container",
};

/** How the page around the chat looks. HubSpot's pages rely on these names. */
export const chatStyle = `
html.hs-messages-widget-open.hs-messages-mobile,
html.hs-messages-widget-open.hs-messages-mobile body {overflow:hidden!important;position:relative!important}
html.hs-messages-widget-open.hs-messages-mobile body {height:100%!important;margin:0!important}
html.hs-messages-widget-open.hs-messages-fullscreen {overflow:hidden!important}
${chat} {display:initial!important;position:fixed!important;bottom:0!important;z-index:2147483647}
${chat}.widget-align-left {left:0!important}
${chat}.widget-align-right {right:0!important}
${chat}.widget-align-center {bottom:32px!important;left:50%!important;transform:translateX(-50%)!important}
${chat}.widget-spotlight-positioned {bottom:32px!important}
${chat} iframe {position:absolute!important;right:0!important;bottom:0!important;display:initial!important;width:100%!important;height:100%!important;border:none!important;background:transparent!important}
${chat}.hs-messages-lightbox-expanded {${filled};transform:none!important;z-index:2147483647!important}
${chat}.hs-messages-lightbox-expanded iframe {position:fixed!important;${filled}}
${shadow} {position:absolute;bottom:0;display:initial!important;width:0;height:0;content:"";z-index:-1}
${shadow}.active {width:400px;height:400px}
.hs-drag-handle {position:absolute;display:none;align-items:center;height:60px;color:#676565;cursor:grab;opacity:1;transition:opacity .5s ease .5s}
.hs-drag-handle--v1--left,.hs-drag-handle--v1--right {bottom:26px;box-sizing:border-box;justify-content:center;width:32px;height:40px;border:1px solid #676565;border-radius:8px;background-color:#fff;box-shadow:0 2px 8px rgb(0 0 0/12%);color:#4d4c4c;transition:opacity .5s ease .5s,background-color .1s ease-in-out}
.hs-drag-handle--v1--left:hover,.hs-drag-handle--v1--right:hover {background-color:#f5f3f2}
.hs-drag-handle--v1--left {left:84px}
.hs-drag-handle--v1--right {right:84px}
.hs-drag-handle--v2--pill-launcher--left {right:10px;bottom:20px}
.hs-drag-handle--v2--pill-launcher--right {bottom:20px;left:10px}
${chat} .hs-drag-handle--v2--widget-open--left {right:-5px;bottom:20px;display:none!important}
${chat} .hs-drag-handle--v2--widget-open--right {bottom:20px;left:-5px;display:none!important}
${chat}:hover .hs-drag-handle--v2--widget-open--left,
${chat}:hover .hs-drag-handle--v2--widget-open--right {display:flex!important}
.hs-drag-handle--v2--hidden--left,.hs-drag-handle--v2--hidden--right {opacity:0!important;pointer-events:none!important;transition:none!important}
.hs-drag-overlay {position:absolute;inset:0;display:none;user-select:none;z-index:999}
@media print {${chat}.hs-widget-hide-on-print {display:none!important}}
`;

/** Add the CSS without a style element, for pages whose policy forbids those. */
export const adoptStyle = (css: string, signal: AbortSignal) => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  document.adoptedStyleSheets.push(sheet);
  signal.addEventListener(
    "abort",
    () => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
        (entry) => entry !== sheet
      );
    },
    { once: true }
  );
};
