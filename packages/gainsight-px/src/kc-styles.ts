import type { Value } from "@ownside/core/values";
import { fieldsOf, isNumber, textOf } from "@ownside/core/values";
import { readableOn } from "@ownside/widget/theme";

import type { CenterConfig } from "./kc-config.js";

const corners = new Map(
  Object.entries({ ROUND: "32px", SQUARE: "8px", SQUIRCLE: "24px" })
);
const colorOf = (value: Value) => {
  const color = textOf(value) ?? "";
  return CSS.supports("color", color) ? color : undefined;
};
const fontOf = (value: Value) => {
  const font = textOf(value);
  return font ? `${JSON.stringify(font)}, sans-serif` : undefined;
};
/** The colors, fonts and sizes of an account as custom properties. */
export const themeOf = ({
  bubble,
  launcher,
  notifications,
  theme,
  zIndex,
}: CenterConfig) => {
  const cards = fieldsOf(theme.cardColors);
  const texts = fieldsOf(theme.textColors);
  const fonts = fieldsOf(theme.typography);
  const accent = colorOf(theme.accentColor);
  const { widgetSpacing: space } = theme;
  return Object.entries({
    accent,
    background: colorOf(theme.backgroundColor),
    "bubble-back": colorOf(bubble?.backgroundColor),
    "bubble-text": colorOf(bubble?.textColor),
    "count-back": colorOf(notifications?.backgroundColor),
    "count-text": colorOf(notifications?.textColor),
    edge: colorOf(cards.borderColor),
    "edge-hover": colorOf(cards.borderHoverColor),
    face: fontOf(fonts.bodyFontFamily),
    "face-title": fontOf(fonts.headerFontFamily),
    item: colorOf(cards.backgroundColor),
    layer: String(zIndex),
    "on-accent": accent && readableOn(accent),
    radius: corners.get(textOf(theme.borderRadius) ?? ""),
    shadow: colorOf(cards.shadowColor),
    size: `${launcher.size}px`,
    space: isNumber(space) ? `${space}px` : undefined,
    subtitle: colorOf(texts.subtitleColor),
    text: colorOf(texts.bodyColor),
    title: colorOf(texts.titleColor),
  }).filter((entry): entry is [string, string] => entry[1] !== undefined);
};

export const centerStyles = `
:host{--kc-accent:#1f5fff;--kc-on-accent:#fff;--kc-background:#fff;--kc-text:#24272e;--kc-title:#16181d;--kc-subtitle:#5c6370;--kc-item:#f6f7f9;--kc-edge:#dfe2e8;--kc-edge-hover:var(--kc-accent);--kc-shadow:rgb(0 0 0/.08);--kc-radius:8px;--kc-space:24px;--kc-size:56px;--kc-face:system-ui,sans-serif;--kc-face-title:var(--kc-face);--kc-count-back:#d32f2f;--kc-count-text:#fff;--kc-bubble-back:#fff;--kc-bubble-text:#24272e}
.px-widget-icon-frame,.px-widget-window,.speech{font:14px/1.45 var(--kc-face);color:var(--kc-text)}
.starter{position:fixed;z-index:var(--kc-layer);width:var(--kc-size);height:var(--kc-size)}
.px-widget-icon-frame{display:grid;place-items:center;width:100%;height:100%;padding:0;border:0;border-radius:50%;background:var(--kc-accent);color:var(--kc-on-accent);box-shadow:0 4px 14px rgb(0 0 0/.25);touch-action:none}
.drawing{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;object-fit:contain}
.px-widget-icon-frame .drawing{width:55%;height:55%}
.starter .count{position:absolute;top:-4px;inset-inline-end:-4px;pointer-events:none}
.count{min-width:20px;padding:0 6px;border-radius:10px;background:var(--kc-count-back);color:var(--kc-count-text);font:600 12px/20px var(--kc-face);text-align:center}
.speech{position:absolute;inset-block-end:calc(100% + 12px);inset-inline-end:0;display:flex;gap:4px;width:max-content;max-width:240px;padding:10px 8px 10px 14px;border-radius:12px;background:var(--kc-bubble-back);color:var(--kc-bubble-text);box-shadow:0 4px 18px rgb(0 0 0/.2)}
.starter.left .speech{inset-inline:0 auto}
.speech .tool{width:24px;height:24px}
.px-widget-window{position:fixed;z-index:var(--kc-layer);display:flex;flex-direction:column;overflow:hidden;border-radius:var(--kc-radius);background:var(--kc-background);box-shadow:0 8px 32px rgb(0 0 0/.22);outline:0}
.resizer{flex:none;height:6px;margin-block-end:-6px;cursor:ns-resize;touch-action:none}
.bar{display:flex;justify-content:flex-end;gap:4px;padding:8px 8px 0}
.tool{display:inline-grid;flex:none;place-items:center;width:32px;height:32px;padding:0;border:0;border-radius:8px;background:none;color:var(--kc-accent)}
.tool:hover{background:rgb(127 127 127/.15)}
.screens{flex:1;min-height:0}
.screen{display:flex;flex-direction:column;height:100%}
.scroll{flex:1;min-height:0;padding:0 16px 16px;overflow:auto;overscroll-behavior:contain}
.widgets{display:grid;gap:var(--kc-space);align-content:start}
.top{display:flex;align-items:center;gap:8px;padding:0 12px 8px}
.top .name{flex:1;min-width:0;font:600 16px/1.3 var(--kc-face-title);color:var(--kc-title);overflow-wrap:anywhere}
h1,h2,h3{margin:0;font-family:var(--kc-face-title);color:var(--kc-title)}
.hello h1{font-size:16px;font-weight:500}
.hello h2{margin-top:4px;font-size:22px;line-height:1.25}
.title{display:flex;align-items:center;gap:8px}
.title h2{font-size:16px}
.title .share{margin-inline-start:auto}
.title .arrows{display:flex;margin-inline-start:auto}
.subtitle{margin:2px 0 0;color:var(--kc-subtitle)}
.items{display:grid;gap:8px;margin:10px 0 0;padding:0;list-style:none}
.items.GRID{grid-template-columns:1fr 1fr}
.items.CARD,.items.THUMBNAIL{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}
.items.CARD>li{flex:0 0 calc((100% - 16px)/3);scroll-snap-align:start}
.items.THUMBNAIL>li{flex:0 0 100%;scroll-snap-align:start}
.items.TILE{grid-template-columns:repeat(3,1fr)}
.items.whole{display:grid;overflow:visible}
.items.whole.CARD{grid-template-columns:repeat(3,1fr)}
.item{display:flex;gap:10px;align-items:flex-start;width:100%;height:100%;padding:10px 12px;border:1px solid var(--kc-edge);border-radius:var(--kc-radius);background:var(--kc-item);box-shadow:0 0 8px var(--kc-shadow);text-align:start}
.item:hover:enabled{border-color:var(--kc-edge-hover)}
.item .drawing{flex:none;color:var(--kc-accent)}
:is(.GRID,.CARD,.TILE,.THUMBNAIL) .item{flex-direction:column}
:is(.CARD,.TILE,.THUMBNAIL) .item .drawing{width:100%;height:48px}
.THUMBNAIL .item .drawing{height:120px}
.item strong{display:block;color:var(--kc-title);overflow-wrap:anywhere}
.item p{margin:2px 0 0;color:var(--kc-subtitle)}
.item .words{flex:1;min-width:0}
.facts{display:flex;gap:12px;margin-top:6px;color:var(--kc-subtitle);font-size:12px}
.facts>*{display:inline-flex;gap:4px;align-items:center}
.facts .drawing{width:14px;height:14px}
.more{display:flex;gap:4px;margin:10px auto 0;padding:4px 8px;border:0;background:none;color:var(--kc-accent);font-weight:600}
progress{width:100%;height:6px;margin-top:8px;border:0;border-radius:3px;overflow:hidden;background:var(--kc-edge);accent-color:var(--kc-accent)}
.mark{display:grid;flex:none;place-items:center;width:22px;height:22px;border:1.500px solid var(--kc-accent);border-radius:6px;color:var(--kc-accent);font-size:12px}
.mark.round{border-radius:50%}
.done .mark{background:var(--kc-accent);color:var(--kc-on-accent)}
.done strong{text-decoration:line-through}
.search{display:flex;align-items:center;gap:8px;padding:0 10px;border:1px solid var(--kc-edge);border-radius:var(--kc-radius);background:var(--kc-item)}
.search:focus-within{border-color:var(--kc-accent)}
.search .drawing{flex:none;color:var(--kc-accent)}
.search input{flex:1;min-width:0;padding:10px 0;border:0;background:none;outline:0}
.search input::-webkit-search-cancel-button{display:none}
.row{position:relative;display:flex;align-items:center;gap:8px;margin-bottom:12px}
.row .search{flex:1}
.empty{padding:48px 16px;color:var(--kc-subtitle);text-align:center}
.items mark{background:none;color:inherit;font-weight:700}.items mark~span,.items span:has(~mark){font-weight:400}
.tabs{display:flex;gap:4px;margin:12px 0;overflow-x:auto;scrollbar-width:thin}
.tabs button{flex:none;padding:6px 10px;border:0;border-bottom:2px solid transparent;background:none}
.tabs [aria-selected=true]{border-color:var(--kc-accent);color:var(--kc-accent);font-weight:600}
.menu{position:absolute;z-index:1;inset-block-start:100%;inset-inline:0;display:grid;max-height:220px;margin-top:4px;padding:6px;overflow:auto;border:1px solid var(--kc-edge);border-radius:8px;background:var(--kc-background);box-shadow:0 6px 20px rgb(0 0 0/.18)}
.menu b{padding:6px 8px;color:var(--kc-subtitle);font-size:12px}
.menu button{padding:7px 8px;border:0;border-radius:6px;background:none;text-align:start}
.menu button:hover,.menu [aria-selected=true]{background:var(--kc-item)}
.menu [aria-selected=true]{color:var(--kc-accent);font-weight:600}
.article{padding-top:4px;overflow-wrap:anywhere}
.article img{max-width:100%}
.by{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:8px 0;color:var(--kc-subtitle)}
.face{display:grid;place-items:center;width:32px;height:32px;border-radius:50%;background:var(--kc-accent);color:var(--kc-on-accent);object-fit:cover}
.status{padding:2px 8px;border-radius:10px;font-size:12px}
.vote{display:inline-flex;align-items:center;gap:6px;padding:5px 10px;border:1px solid var(--kc-accent);border-radius:8px;background:none;color:var(--kc-accent)}
.vote[aria-pressed=true]{background:var(--kc-accent);color:var(--kc-on-accent)}
.reply{padding:10px 0;border-top:1px solid var(--kc-edge)}
.ends{display:flex;justify-content:space-between;gap:8px;padding:10px 16px;border-top:1px solid var(--kc-edge)}
.link{padding:0;border:0;background:none;color:var(--kc-accent);text-decoration:underline}
.form{display:grid;gap:12px}
.form :is(input,textarea),.pick>button{width:100%;padding:10px 12px;border:1px solid var(--kc-edge);border-radius:8px;background:var(--kc-item);text-align:start}
.form textarea{min-height:120px;resize:vertical}
.pick{position:relative}
.main{padding:10px 18px;border:0;border-radius:8px;background:var(--kc-accent);color:var(--kc-on-accent);font-weight:600}
.thanks{display:grid;gap:10px;place-items:center;padding:48px 16px;text-align:center}
.thanks .drawing{width:56px;height:56px;color:var(--kc-accent)}
.ask{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;padding:10px 12px;border:1px solid var(--kc-accent);border-radius:var(--kc-radius);background:none;text-align:start}
.frame{flex:1;width:100%;min-height:0;border:0}
.enter{animation:kc-enter .16s ease-out}
@keyframes kc-enter{from{opacity:0;translate:0 8px}}
@media (prefers-reduced-motion:reduce){.enter{animation:none}.items{scroll-behavior:auto}}
`;
