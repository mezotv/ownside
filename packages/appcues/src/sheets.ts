/**
 * The layout of the content. Class names, custom elements and measures follow
 * Appcues, because the CSS that accounts write targets them.
 */
const small =
  'is([data-pattern-type="shorty"], [data-pattern-type="slideout"])';
const card = `appcues-container:${small}:not(.appcues-fullscreen)`;
const inner = `appcues:${small}`;

/** The nine places of a small window, for its outer or its inner box. */
const places = (owner: string, box: string) => `
${owner}[data-position$="ight"] ${box} { right: 20px; }
${owner}:is([data-position$="Left"], [data-position="left"]) ${box} { left: 20px; }
${owner}:is([data-position="left"], [data-position="right"], [data-position="center"]) ${box} {
  top: 50%;
  transform: translateY(-50%);
}
${owner}[data-position="center"] ${box} { transform: translateY(-54%); }
${owner}:is([data-position="top"], [data-position="center"], [data-position="bottom"]) ${box} {
  left: 0;
  right: 0;
  margin-inline: auto;
}
${owner}[data-position^="top"] ${box} { top: 20px; }
${owner}[data-position^="bottom"] ${box} { bottom: 20px; }
${owner}.apc-hidden ${box} {
  opacity: 0;
  transition: transform 0.5s ease-in, opacity 0.4s cubic-bezier(0.5, 1, 1, 1);
}
${owner}.apc-hidden[data-position="top"] ${box} { transform: translateY(-50%); }
${owner}.apc-hidden[data-position="bottom"] ${box} { transform: translateY(50%); }
${owner}.apc-hidden:is([data-position="topLeft"], [data-position="bottomLeft"]) ${box} { transform: translate(-50%); }
${owner}.apc-hidden:is([data-position="topRight"], [data-position="bottomRight"]) ${box} { transform: translate(50%); }
${owner}.apc-hidden[data-position="left"] ${box} { transform: translate(-50%, -50%); }
${owner}.apc-hidden[data-position="right"] ${box} { transform: translate(50%, -50%); }
${owner}.apc-hidden[data-position="center"] ${box} { transform: translateY(-50%) scale(0.97); }
`;
const slide =
  "transform 0.8s cubic-bezier(0.2, 0.84, 0.35, 1), opacity 0.5s cubic-bezier(0, 0, 0, 1) 0.1s";

/** For the page: containers, beacons and checklists. */
export const pageSheet = `
div.appcues { position: static; }
appcues-layer { position: static; display: block; line-height: 1; }
.appcues-noscroll { overflow: hidden; }
appcues-container.appcues-ontop { z-index: 2147483547; }
appcues-container.appcues-fullscreen {
  position: fixed;
  inset: 0 auto auto 0;
  width: 100%;
  height: 100%;
  overflow-y: auto;
}
appcues-container > iframe, appcues-layer .hotspot > iframe {
  display: block;
  box-sizing: content-box;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  outline: none;
  box-shadow: none;
}
${card} {
  position: fixed;
  width: 400px;
  height: 150px;
  max-height: calc(100vh - 40px);
  overflow-y: auto;
  box-shadow: 2px 3px 9px rgb(0 0 0 / 30%);
  transition: ${slide};
}
@media screen and (width <= 440px) {
  ${card} { width: calc(100% - 40px) !important; }
}
${places(card, "")}
appcues-layer :is(.hotspots, .hotspot) { position: static; }
appcues-layer .hotspot.appcues-animated { transition: top 0.1s, left 0.1s; }
appcues-layer .beacon-container { position: relative; width: 24px; max-width: 24px; }
appcues-layer .beacon {
  position: relative;
  cursor: pointer;
  transform-origin: 12px 12px;
  transition: transform 80ms cubic-bezier(0, 0, 0, 1);
}
appcues-layer .beacon .beacon-inner { transform-origin: 12px 12px; transition: transform 0.1s; }
appcues-layer .beacon .beacon-outer { transform-origin: 11px 11px; }
appcues-layer .beacon:hover { transform: scale(1.25); }
appcues-layer .beacon:hover .beacon-inner { transform: scale(1.5); }
appcues-layer .beacon:is(:active, :focus) { transform: scale(0.75); }
appcues-layer .hotspot.apc-hidden .beacon { visibility: hidden; transform: scale(0); }
appcues-layer .hotspot.apc-hidden .apc-spotlight { visibility: hidden; opacity: 0; }
appcues-layer .hotspot.apc-beacon-hidden .beacon-container { display: none; }
appcues-layer .hotspot .apc-animated-backdrop { transition: opacity 0.3s; }
appcues-layer .beacon .hotspot-animation-pulse { animation: 3s ease-out 2s infinite appcues-beacon-pulse; }
@keyframes appcues-beacon-pulse {
  0% { stroke-width: 22px; transform: scale(0.1); }
  25% { stroke-width: 0.5px; transform: scale(1); }
  30%, 100% { stroke-width: 0; }
}
appcues-layer .hotspot > iframe {
  min-width: 0;
  min-height: 0;
  background-color: transparent;
  transition: opacity 0.16s cubic-bezier(0, 0, 0, 1), transform 80ms cubic-bezier(0, 0, 0, 1);
}
appcues-layer .hotspot > iframe.apc-hidden { visibility: hidden; opacity: 0.01; transform: scale(0.97); }
.appcues iframe.appcues-tooltip-hidden { display: none !important; }
appcues-layer iframe.align-top { transform-origin: bottom; }
appcues-layer iframe.align-top-left { transform-origin: 100% 100%; }
appcues-layer iframe.align-top-right { transform-origin: 0 100%; }
appcues-layer iframe.align-bottom { transform-origin: top; }
appcues-layer iframe.align-bottom-left { transform-origin: 100% 0; }
appcues-layer iframe.align-bottom-right { transform-origin: 0 0; }
.apc-sequential-hotspot ~ .apc-sequential-hotspot .apc-sequential-backdrop { display: none; }
appcues-checklist { position: fixed; bottom: 30px; z-index: 2147483647; transition: all 0.5s ease-in-out; }
appcues-checklist.apcl-right { right: 30px; }
appcues-checklist.apcl-right.first-view { right: -300px; }
appcues-checklist.apcl-left { left: 30px; }
appcues-checklist.apcl-left.first-view { left: -300px; }
appcues-debugger {
  position: fixed;
  bottom: 0;
  left: 15px;
  z-index: 2147483548;
  width: calc(100vw - 30px);
  min-width: 300px;
  max-width: 600px;
}
appcues-debugger.expanded { max-height: 450px; }
appcues-debugger.collapsed { max-height: 35px; }
@media (prefers-reduced-motion: reduce) {
  appcues-container, appcues-layer *, appcues-checklist { animation: none !important; transition: none !important; }
}
`;

/** Text and form defaults that every frame starts from. */
export const contentSheet = `
body { margin: 0; }
div, p, ul, ol, table, dl, blockquote, pre { font-size: 14px; line-height: 1.6em; }
p, ul, ol, table, dl, figure, blockquote, pre { margin: 0 0 15px; }
ul, ol { padding-left: 2em; }
:is(ul, ol) :is(ul, ol) { margin: 2px; }
h1, h2, h3, h4, h5, h6 { margin: 0 0 0.5em; color: #000; font-weight: 700; line-height: 1.3; }
h1 { font-size: 36px; }
h2 { margin-bottom: 0.7em; font-size: 24px; }
h3 { font-size: 21px; }
h4 { font-size: 18px; }
h5 { font-size: 16px; line-height: normal; }
h6 { font-size: 12px; line-height: normal; text-transform: uppercase; }
a[href], a[data-step] { color: #15c; cursor: pointer; text-decoration: none; }
img, video { height: auto; }
img, video, object, embed { width: auto; max-width: 100%; }
blockquote { margin-left: 1.6em; color: #777; font-style: italic; }
hr { height: 1px; margin-bottom: 15px; border: 0; border-top: 1px solid #ccc; }
code, pre { font-family: Menlo, Monaco, monospace; }
code { background-color: #d8d7d7; }
pre { overflow: auto; padding: 1em; border: 1px solid #ddd; border-radius: 3px; background: #f8f8f8; color: #888; font-size: 90%; }
table { width: 100%; border-collapse: collapse; }
table :is(td, th) { padding: 5px; border: 1px solid #ddd; vertical-align: top; }
.sr-only { position: absolute; overflow: hidden; width: 1px; height: 1px; margin: -1px; clip-path: inset(50%); white-space: nowrap; }
#pattern-title, *:focus:not(:focus-visible) { outline: none; }
.appcues-responsive-embed { position: relative; display: block; overflow: hidden; max-width: 100%; height: auto; padding-bottom: 56.25%; }
.appcues-responsive-embed :is(iframe, object, embed) { position: absolute; inset: 0; width: 100%; height: 100%; }
`;

const formSheet = `
cue section form { margin: 0; }
cue section :is(input, textarea) {
  width: 95%;
  padding: 8px;
  border: 1px solid #ddd;
  color: initial;
  font-size: 14px;
}
cue section input[type="date"] { font-family: inherit; }
cue section .label-display { display: block; margin: 5px 0; padding: 8px; font-size: 14px; font-weight: 700; }
cue section .form-field { margin: 10px 0; padding: 10px 0; font-size: 1.1em; }
cue section .field-option { display: block; margin: 5px 0; padding: 5px; border-radius: 3px; font-weight: 400; }
cue section .field-option input:is([type="radio"], [type="checkbox"]) {
  position: absolute;
  overflow: hidden;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  border: 0;
  clip-path: inset(50%);
}
cue section .field-option input + span::before {
  content: "";
  display: inline-block;
  width: 0.8em;
  height: 0.8em;
  margin-right: 0.7em;
  border: 0.125em solid #fff;
  border-radius: 1em;
  box-shadow: 0 0 0 0.15em #888;
  vertical-align: -0.05em;
  transition: all 0.5s;
}
cue section .field-option input[type="checkbox"] + span::before { border-radius: 0; }
cue section .field-option input:checked + span::before { background: #5cb85c; box-shadow: 0 0 0 0.25em #888; }
cue section .field-option input:focus + span::before { outline: 2px solid #6495ed; outline-offset: 5px; }
cue section .field-option input:disabled + span { cursor: no-drop; }
cue section .rating-options { display: table; width: 100%; }
cue section .rating-option { display: table-cell; min-width: 9%; padding: 0 5px; cursor: pointer; font-weight: 400; text-align: center; }
cue section .rating-option span { display: block; padding: 10px; border: 1px solid #eee; border-radius: 3px; background-color: #eee; }
cue section .rating-option span:hover { border-color: #777; background-color: #888; color: #fff; }
cue section .rating-option input[type="radio"] { display: none; }
cue section .rating-option input:checked + span { border-color: #429fde; background-color: #6eb5e5; color: #fff; }
cue section .rating-labels :is(.left, .right) { display: inline-block; width: 50%; }
cue section .rating-labels .right { text-align: right; }
cue section .rating-labels small { margin: 2px 5px; }
cue section .appcues-error label, cue section .appcues-error ul.messages { color: #eb6e5e; }
cue section .appcues-error ul.messages { margin: 5px 0; padding: 0; list-style: none; }
cue section .appcues-error :is(input[type="text"], textarea) { border-color: #eb6e5e; }
`;

export const modalSheet = `${contentSheet}
appcues {
  position: fixed;
  inset: 0;
  z-index: 2147483547;
  display: block;
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  min-height: 100%;
  padding: 40px 0;
  overflow-y: auto;
  overflow-wrap: break-word;
  font-family: "Helvetica Neue", Helvetica, sans-serif;
  font-size: 14px;
}
@media screen and (width <= 480px) { appcues { padding: 10px; } }
appcues:is([data-pattern-type="modal"], [data-pattern-type="fullscreen"], [data-pattern-type="left"]) {
  transition: opacity 0.16s cubic-bezier(0, 0, 0, 1), transform 0.32s cubic-bezier(0, 0, 0, 1);
}
appcues:is([data-pattern-type="modal"], [data-pattern-type="fullscreen"]).apc-hidden { visibility: hidden; opacity: 0; transform: scale(0.97); }
appcues[data-pattern-type="left"] { right: auto; min-width: 95%; padding: 0; }
appcues[data-pattern-type="left"].apc-hidden { visibility: hidden; opacity: 0; transform: translate(-400px); }
${inner} { padding: 0; overflow: hidden; }
${inner} modal-container { display: inline-block; width: 400px; max-width: 400px; transition: ${slide}; }
${inner} modal-container.fullscreen { position: fixed; max-height: calc(100vh - 40px); overflow-y: auto; }
${inner} modal-container.fullscreen cue { overflow: hidden; }
@media screen and (width <= 440px) {
  ${inner} modal-container { width: 100%; }
  ${inner} modal-container.fullscreen { max-width: calc(100% - 40px); }
}
${places(inner, "modal-container.fullscreen")}
cue {
  position: relative;
  display: block;
  box-sizing: border-box;
  width: 100%;
  max-width: 650px;
  margin: 0 auto;
  padding: 20px;
  border-radius: 0 0 3px 3px;
  background-color: #fff;
  color: #888;
  box-shadow: 0 0 6px #aaa;
}
cue.appcues-actions-hidden { min-height: 360px; }
cue > section { display: block; max-width: 100%; margin: 0; padding: 0; outline: none; line-height: 1; }
cue > section * { box-sizing: border-box; }
cue header { position: relative; }
cue header h2 { margin: 0 0 15px; color: #333; font-size: 18px; font-weight: 600; }
cue strong { color: #6f6f6f; }
cue .apc-hero { margin: -21px -21px 0; padding: 4em 0; background-position: 50%; background-size: cover; text-align: center; }
cue .apc-hero :is(h1, h2) { color: #fff; }
appcues:not([data-pattern-type="fullscreen"]) cue { box-shadow: none; }
${inner} cue { min-height: 150px; }
appcues[data-pattern-type="left"] cue { min-height: 100%; margin: 0; padding-top: 26px; border-radius: 0; }
.appcues-actions { position: absolute; bottom: 0; left: 0; box-sizing: border-box; width: 100%; padding: 20px; }
.appcues-actions.hidden { display: none; }
.appcues-actions-left, .appcues-actions-right { display: inline-block; width: 50%; }
.appcues-actions-left { text-align: left; }
.appcues-actions-right { text-align: right; }
.appcues-actions-full-row { width: 100%; }
.appcues-actions-align-center { text-align: center; }
.appcues-progress {
  box-sizing: border-box;
  width: 100%;
  max-width: 650px;
  height: 6px;
  margin: 0 auto;
  overflow: hidden;
  border: 1px solid #ccc;
  border-radius: 3px 3px 0 0;
  background-color: #ddd;
}
appcues:not([data-pattern-type="fullscreen"]) .appcues-progress { border: none; }
appcues[data-pattern-type="left"] .appcues-progress { position: absolute; top: 0; z-index: 1; margin: 0; border-radius: 0; }
.appcues-progress-bar-success { width: 0; height: 100%; border-radius: 0 3px 3px 0; background-color: #5cb85c; transition: width 0.7s ease-out 0.4s; }
.appcues-progress-bar-success[aria-valuenow="100"] { border-radius: 0; }
.appcues-button {
  position: relative;
  display: inline-block;
  padding: 8px 18px;
  border-radius: 3px;
  background-color: #ccc;
  color: #fff;
  cursor: pointer;
  font-weight: 700;
  line-height: 1.42857em;
  text-decoration: none;
  transition: background-color 0.2s ease-out, color 0.2s ease-out;
  user-select: none;
}
.appcues-button:is([data-step], [href]) { color: #fff; }
.appcues-button:hover { background-color: #dedede; color: #000; }
.appcues-button-success { background-color: #5cb85c; }
.appcues-button-success:hover { background-color: #75c375; }
.appcues-skip { position: relative; width: 100%; max-width: 650px; margin: 0 auto; }
appcues[data-pattern-type="left"] .appcues-skip { position: absolute; margin: 6px 0; }
.appcues-skip > a {
  position: absolute;
  top: 0;
  right: 0;
  z-index: 10;
  display: block;
  box-sizing: border-box;
  width: 35px;
  padding: 3px 10px 5px;
  border-bottom-left-radius: 3px;
  background-color: #ddd;
  color: #888;
  font-size: 23px;
  line-height: 1;
  opacity: 0.3;
  text-align: center;
  transition: opacity 0.2s ease-out;
}
.appcues-skip > a:hover { color: #222; opacity: 1; }
.appcues-backdrop { position: fixed; inset: 0; z-index: 2147483546; background-color: #eee; transition: opacity 0.32s linear; }
.appcues-backdrop:not([data-pattern-type="fullscreen"]) { background-color: #000; opacity: 0.7; }
.appcues-backdrop:is(.apc-hidden, .appcues-backdrop-transparent) { visibility: hidden; opacity: 0 !important; }
@media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
${formSheet}`;

/** Flows from before version 2 have their buttons below the content. */
export const legacySheet = `
appcues cue { min-height: 400px; padding: 20px 20px 80px; }
${inner} modal-container { min-height: 156px; }
`;

const arrows = [
  [
    "top",
    "top: 100%; border-width: 10px 10px 0; border-color: #ddd transparent;",
  ],
  [
    "bottom",
    "bottom: 100%; border-width: 0 10px 10px; border-color: #ddd transparent;",
  ],
  [
    "left",
    "left: 100%; border-width: 10px 0 10px 10px; border-color: transparent #ddd;",
  ],
  [
    "right",
    "right: 100%; border-width: 10px 10px 10px 0; border-color: transparent #ddd;",
  ],
];
const ends = `
.content:is(.content-top, .content-bottom) .panel::before { left: 50%; margin-left: -10px; }
.content:is(.content-top-right, .content-bottom-right) .panel::before { left: 10px; }
.content:is(.content-top-left, .content-bottom-left) .panel::before { right: 10px; }
.content:is(.content-left, .content-right) .panel::before { top: 50%; margin-top: -10px; }
.content:is(.content-left-top, .content-right-top) .panel::before { bottom: 10px; }
.content:is(.content-left-bottom, .content-right-bottom) .panel::before { top: 10px; }
.content:is(.content-top, .content-bottom) { text-align: center; }
.content:is(.content-top-left, .content-bottom-left, .content-left, .content-left-top, .content-left-bottom) { text-align: right; }
.content.content-bottom { vertical-align: top; }
.content[class*="content-top"] .panel { margin-bottom: 15px; }
.content[class*="content-bottom"] .panel { margin-top: 15px; }
.content:is(.content-left, .content-left-top, .content-left-bottom) .panel { margin-right: 15px; }
.content:is(.content-right, .content-right-top, .content-right-bottom) .panel { margin-left: 15px; }
`;
export const tooltipSheet = `${contentSheet}
html, body { display: block; margin: 0; padding: 0; overflow: hidden; }
body { background: none; font-family: "Helvetica Neue", Helvetica, sans-serif; font-size: 13px; line-height: 1.3; }
small { font-size: 85%; }
.text-muted { color: #888; }
.tooltip { display: table; width: 100%; overflow-wrap: break-word; }
.tooltip p:last-child { margin-bottom: 0; }
.content { display: table-cell; color: #333; vertical-align: bottom; }
.panel {
  position: relative;
  display: inline-block;
  min-width: 250px;
  margin: 0 3px 2px;
  padding: 5px;
  border: 1px solid #ddd;
  border-radius: 3px;
  background-color: #fff;
  box-shadow: 3px 2px rgb(238 238 238 / 60%);
  text-align: left;
}
.content .panel::before { content: ""; position: absolute; z-index: 2; width: 0; height: 0; border-style: solid; }
${arrows.map(([side, rule]) => `.content:is(.content-${side}, [class*="content-${side}-"]) .panel::before { ${rule} }`).join("\n")}
${ends}
.panel-content { padding: 5px; }
.panel-content-actions { display: table; width: 100%; padding: 0; }
.panel-content-actions :is(.appcues-actions-left, .appcues-actions-right) { display: table-cell; width: 50%; padding-block: 5px; vertical-align: middle; }
.panel-content-actions .appcues-actions-left { padding-left: 5px; font-size: 13px; text-align: left; }
.panel-content-actions .appcues-actions-right { padding-right: 5px; text-align: right; }
.appcues-skip { color: #888; cursor: pointer; font-size: 11px; transition: color 0.2s ease-out; user-select: none; }
.appcues-skip:hover { color: #4baad4; }
.panel-content-actions .appcues-skip { opacity: 0.5; }
.panel-content-actions .appcues-skip:hover { opacity: 1; }
.exit-tooltip-container { position: absolute; top: 0; right: 10px; }
.exit-tooltip { color: #888; cursor: pointer; opacity: 0.5; }
.exit-tooltip:hover { opacity: 1; }
.appcues-button {
  position: relative;
  display: inline-block;
  padding: 8px 18px;
  border-radius: 3px;
  background-color: #ccc;
  color: #fff;
  cursor: pointer;
  font-weight: 700;
  text-decoration: none;
  transition: background-color 0.2s ease-out, color 0.2s ease-out;
  user-select: none;
}
.appcues-button:is([data-step], [href]) { color: #fff; }
.appcues-button:hover { background-color: #dedede; color: #000; }
.appcues-button-success { background-color: #5cb85c; }
.appcues-button-success:hover { background-color: #75c375; }
.panel-content-actions .appcues-button { padding: 5px 14px; font-size: 85%; }
@media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
`;

const surveyFont = '"Source Sans Pro", "Helvetica Neue", Helvetica, sans-serif';
/** The survey at the bottom of the window. */
export const surveySheet = `
@import url("https://fonts.googleapis.com/css?family=Source+Sans+Pro:400,400i,600");
html { font-family: ${surveyFont}; }
html * { box-sizing: border-box; }
body { margin: 0; }
a { cursor: pointer; }
@keyframes nps-enter {
  0% { opacity: 0; transform: translateY(10px); }
  30% { opacity: 0; }
  to { opacity: 1; transform: translateY(0); }
}
.appcues-nps {
  position: fixed;
  inset: auto 0 0;
  z-index: 10000001;
  width: 75%;
  margin-inline: auto;
  border-radius: 5px 5px 0 0;
  box-shadow: 0 0 30px rgb(0 0 0 / 10%);
  text-align: center;
  animation: nps-enter 0.2s ease-out forwards;
}
.appcues-nps[data-state="closed"] { opacity: 0; transform: translateY(10px) scale(0); transform-origin: 100% 100%; animation: none; }
.nps-modal { width: 100%; padding-top: 40px; border-radius: 5px 5px 0 0; text-align: center; }
.nps-modal.qualitative { height: 225px; }
:is(.ask-me-later, .back-to-nps) {
  position: absolute;
  top: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 130px;
  padding: 8px 16px 10px;
  background-color: rgb(204 204 204 / 13%);
  font-size: 15px;
}
.ask-me-later { left: 0; border-radius: 5px 0; }
.back-to-nps { right: 0; border-radius: 0 5px; }
.ask-me-later:hover { background-color: rgb(204 204 204 / 33%); }
.back-to-nps:hover { background-color: rgb(0 0 0 / 20%); }
.close-icon { display: flex; padding-right: 8px; font-size: 16px; }
.ask-me-later-text { display: flex; }
:is(.quantitative-question, .qualitative-question) { height: 100%; margin-inline: auto; overflow-y: auto; font-size: 18px; }
.quantitative-question { width: 100%; max-width: 700px; padding-bottom: 12px; text-align: center; }
.qualitative-question { width: 95%; max-width: 600px; }
.question-text { padding: 0 5px; font-size: 18px; }
.qualitative-question textarea {
  width: 100%;
  height: 90px;
  margin: 8px 0 12px;
  padding: 0.5rem;
  border: 2px solid rgb(199 199 199 / 33%);
  border-radius: 3px;
  background-color: rgb(199 199 199 / 13%);
  font-family: inherit;
  font-size: 14px;
}
.nps-options { display: flex; justify-content: space-between; width: 100%; max-width: 500px; margin: 1.5em auto 8px; padding: 0; border: 0; text-align: center; }
.nps-number-option { position: relative; }
.nps-number-input { position: absolute; right: 0; left: 0; height: 100%; margin: 0 auto; opacity: 0; }
.nps-number-input:focus + .nps-number-link { outline: 1px auto #00e; }
.nps-number-link {
  display: block;
  width: 34px;
  height: 33px;
  margin: auto 1px;
  padding: 5px 0;
  border-radius: 3px;
  cursor: pointer;
  font-weight: 700;
  opacity: 0.9;
  text-align: center;
  transition: opacity 0.1s ease-out, transform 0.15s ease-out, box-shadow 0.15s ease-out;
}
.nps-number-link:hover { opacity: 1; box-shadow: 0 4px rgb(255 255 255 / 20%); transform: translateY(-3px) scale(1.06); }
.buttons { display: flex; align-items: center; justify-content: space-between; }
.buttons a { padding: 7px 14px; border-radius: 3px; font-size: 15px; font-weight: 600; opacity: 0.9; }
.buttons a:hover { opacity: 1; }
.buttons .submit-button.disabled { cursor: default; opacity: 0.6; pointer-events: none; }
.appcues-powdered-by-wrapper { display: inline-block; width: 200px; }
.character-count { display: inline-block; padding: 12px; font-size: 13px; }
.numerator-character-count.disabled { font-weight: 700; }
.feedback-tab { right: 0; bottom: 0; display: none; overflow: hidden; margin: 0; }
.feedback-tab.collapsed { display: block; }
.feedback-link { display: block; width: 125px; height: 40px; margin: 0; color: #fff; }
.satisfaction-feedback { float: left; width: 125px; height: 40px; padding: 8px; border-radius: 5px 5px 0 0; box-shadow: 0 0 1px rgb(0 0 0 / 20%); text-align: center; animation: nps-enter 0.2s ease-out forwards; }
.confirmation-toast {
  position: absolute;
  right: 0;
  float: left;
  height: 25px;
  margin: 7px;
  padding-inline: 8px;
  border-radius: 5px;
  box-shadow: 0 0 1px rgb(0 0 0 / 20%);
  font-size: 15px;
  line-height: 25px;
  opacity: 0;
  text-align: center;
  transition: opacity 0.2s;
}
.confirmation-toast[data-state="shown"] { opacity: 1; transition: opacity 0.4s; }
.context-hints { display: flex; justify-content: space-between; max-width: 520px; margin-inline: auto; padding-bottom: 10px; font-size: 13px; }
.not-likely-hint { padding-left: 15px; text-align: left; }
.very-likely-hint { padding-right: 15px; text-align: right; }
@media (width <= 1175px) { .appcues-nps { width: 100%; margin-inline: 0; border-radius: 0; } }
@media (width <= 670px) {
  :is(.ask-me-later, .back-to-nps) { min-width: 100px; padding: 8px; font-size: 12px; }
  .back-to-nps { min-height: 36px; }
  .confirmation-toast { display: none; }
}
@media (width <= 500px) {
  .nps-number-link { width: 32px; }
  .not-likely-hint { padding-left: 5px; }
  .very-likely-hint { padding-right: 5px; }
}
@media (prefers-reduced-motion: reduce) { * { animation-duration: 0s !important; transition: none !important; } }
`;

const itemHover = ".item:hover:not(.actionless)";
const congrats = ".checklist-header.checklist-congrats";
/** Colors and fonts that an account chose for its checklist. */
export const checklistSheet = `${contentSheet}
body { margin: 0; overflow: hidden; }
body * { box-sizing: border-box; font-family: Lato, "Source Sans Pro", Helvetica, Arial, sans-serif; font-size: 16px; line-height: normal; }
.checklist { display: flex; flex-direction: column-reverse; justify-content: flex-start; height: 100%; }
.checklist p { color: #555; font-size: 0.925rem; line-height: 1.4em; }
.beacon {
  position: relative;
  z-index: 2;
  display: inline-block;
  align-self: flex-start;
  margin: 8px;
  padding: 11px 17px 11px 15px;
  border-radius: 120px;
  box-shadow: 0 0 12px rgb(0 0 0 / 25%);
  color: #fff;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.25s ease-out;
}
.beacon.right { align-self: flex-end; }
.beacon:focus-visible { outline-offset: 3px; }
.beacon svg { display: inline-block; margin-right: 0.5rem; vertical-align: middle; }
.beacon .label { display: inline-block; font-weight: 700; vertical-align: middle; }
.beacon .badge {
  position: absolute;
  top: -6px;
  right: -6px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 20px;
  background-color: #fff;
  box-shadow: 0 0 5px rgb(0 0 0 / 20%);
  font-size: 14px;
  font-weight: 800;
}
.checklist-main {
  position: absolute;
  bottom: 30px;
  width: 340px;
  margin: 0 8px 15px;
  border-radius: 3px;
  background: #fff;
  box-shadow: 0 0 8px rgb(0 0 0 / 15%);
  color: #222;
  opacity: 0;
  pointer-events: none;
  transition: all 0.15s;
}
.checklist-main.expanded { bottom: 50px; display: flex; flex-direction: column; max-height: calc(100% - 65px); opacity: 1; pointer-events: auto; }
.checklist-container { height: 100%; min-height: 0; overflow-y: auto; }
.checklist-header { padding: 1.25rem 1.25rem 0.75rem; border-bottom: 1px solid #eee; color: #555; cursor: default; }
${congrats} { position: relative; background-color: #eee; text-align: center; }
${congrats} .emoji { display: block; padding-bottom: 15px; }
${congrats} h1 { margin: 0.25rem 0 1em; font-size: 1.17em; font-weight: 700; }
${congrats} p { font-size: 0.875rem; }
:is(.dismiss-link, .minimize) { position: absolute; top: 1.25rem; right: 1.25rem; border: 0; background: none; color: #999; cursor: pointer; font-size: 0.875rem; font-style: italic; }
.minimize:hover { color: #474747; }
.checklist-header .title { margin: 0; padding: 0; font-size: 1.12rem; }
.checklist-header .desc { margin: 1em 0; font-size: 0.925rem; line-height: 1.4em; }
.progress-container { display: flex; }
.completed-caption { flex: 0; padding-right: 12px; font-size: 0.875em; font-weight: 600; white-space: nowrap; }
.progress-bar { display: flex; flex: 1; border-radius: 20px; background-color: #eee; }
.progress-bar-complete { border-radius: 20px 0 0 20px; transition: width 0.5s ease-out; }
.progress-bar-complete.progress-bar-done { border-radius: 20px; }
.checklist-body { position: relative; }
.checklist-body.show-confirm { min-height: 120px; }
.dismiss-container { position: absolute; top: 0; display: flex; flex-direction: column; align-items: center; overflow-y: auto; width: 100%; height: 100%; background-color: #fff; color: #848484; }
.content-container { position: relative; width: 100%; height: 100%; }
.dismiss-content { top: 50%; width: 100%; max-height: 104px; margin: 0; }
.dismiss-text { padding: 8px 3.25rem; text-align: center; }
.button-container { display: flex; flex-direction: column; align-items: center; padding: 4px 16px; }
.button-row { display: flex; flex-flow: wrap; justify-content: center; width: 100%; }
.button-default {
  flex-grow: 1;
  min-width: calc(50% - 8px);
  margin: 4px;
  padding: 5px 10px;
  border: 2px solid #848484;
  border-radius: 4px;
  background-color: #848484;
  color: #fff;
  cursor: pointer;
  font-weight: 600;
  text-align: center;
  text-decoration: none;
  white-space: nowrap;
}
.button-default:hover { border-color: #474747; background-color: #474747; }
.button-default.alt { border-color: #bbb; background-color: #fff; color: #848484; }
.button-default.alt:hover { border-color: #474747; color: #474747; }
.items { margin-top: 0.5rem; margin-bottom: 0; padding: 0; }
.item { padding: 8px 1.25rem; color: #555; cursor: pointer; list-style-type: none; }
.item p { width: 240px; margin-bottom: 0; }
.item a { position: relative; display: flex; align-items: center; width: 100%; color: #555; outline: 0; text-decoration: none; }
.item a > svg { position: absolute; top: 50%; right: 0; display: block; margin-top: -9px; opacity: 0; transition: all 0.15s ease-out; }
.item .checkmark {
  display: inline-block;
  flex-shrink: 0;
  width: 2rem;
  height: 2rem;
  margin-right: 0.75rem;
  border: 2px solid #555;
  border-radius: 100px;
  background-color: #fff;
  color: #fff;
  line-height: 1.86rem;
  text-align: center;
  vertical-align: middle;
  transition: all 0.25s ease-out;
}
.item .checkmark > span { position: relative; bottom: 1px; display: none; color: #555; line-height: 1.86rem; }
.item .checkmark > span.sequential-label { display: inline-block; }
.item .checkmark > svg { display: none; }
.item.completed .checkmark > svg { display: inline-block; overflow: visible; height: 1.86em; font-size: inherit; }
.item.completed a { color: #999; text-decoration: line-through; }
.item.locked a { color: #eee; }
.item.locked .checkmark { border-color: #eee; }
.item.locked .sequential-label { color: #bbb; }
${itemHover} { background-color: #eee; }
${itemHover} a > svg { opacity: 1; }
.item.actionless:hover { cursor: default; }
${itemHover}.locked { background-color: #fff; cursor: not-allowed; }
${itemHover}.locked a > svg { opacity: 0; }
.checklist-footer { position: relative; display: flex; flex-direction: column; align-items: flex-end; margin: 4px 20px 4px 0; }
.skip-link { width: auto; margin: 0; padding: 0; border: 0; background: none; color: rgb(0 0 0 / 40%); cursor: pointer; font-size: 0.875em; font-style: italic; }
@media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
`;
