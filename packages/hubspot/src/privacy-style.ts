/** The names of variables, IDs and classes are public: accounts style them. */
const color = (name: string, fallback: string) =>
  `var(--hs-banner-${name},${fallback})`;
const accent = color("accentColor", "#425b76");
const ink = "#15295a";
const paper = "#fafbff";
const front = 3_000_000_000;

const reset = `
#hs-banner-parent *{all:revert;box-sizing:border-box;margin:0;padding:0;border:none;background:none;box-shadow:none;font-size:inherit;font-family:inherit;line-height:1.75em}
#hs-banner-parent :is(div,p,span){color:inherit}
#hs-banner-parent li{list-style-position:inside}
#hs-banner-parent li *{display:inline}
#hs-banner-parent .hs-hidden{display:none!important}
#hs-banner-parent .hs-close-button{cursor:pointer;display:block}`;

const notice = `
#hs-banner-parent>:is(#hs-eu-cookie-confirmation,#hs-banner-gpc){position:fixed;inset:${color("inset", "32px 0 auto 0")};z-index:${front};width:${color("width", "67em")};max-width:calc(100% - 64px);max-height:calc(100% - 64px);margin:auto;overflow:auto;border-radius:${color("corners", "12px")};box-shadow:0 8px 28px rgba(0,0,0,.28);background:${color("color", "#fff")};color:${color("text-color", ink)};font:400 ${color("font-size", "14px")}/1.75em ${color("font-family", '"Lato"')},sans-serif;opacity:0;transform:translateY(200vh)}
#hs-banner-parent>.hs-banner-optimization-animation{animation:ownside-hs-banner .5s forwards}
#hs-banner-parent>:focus-visible,#hs-modal-content:focus-visible{outline:none}
@keyframes ownside-hs-banner{0%,99%{opacity:0}0%{transform:translateY(200vh)}to{opacity:1;transform:translateY(${color("translate-y", "0")})}}
#hs-banner-parent :is(#hs-eu-cookie-confirmation-inner,#hs-banner-gpc-inner){display:flex;flex-direction:column;gap:1em;padding:${color("padding", "2.2em")}}
#hs-banner-parent :is(#hs-eu-header-container,#hs-banner-gpc-header){display:flex;justify-content:flex-end}
#hs-banner-parent #hs-eu-header-container{display:${color("close-button-display", "none")}}
#hs-banner-parent :is(#hs-eu-close-button,#hs-banner-gpc-close-button) svg{width:${color("font-size", "14px")};height:${color("font-size", "14px")};color:${color("text-color", ink)}}
#hs-banner-parent #hs-eu-cookie-confirmation-buttons-area{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:flex-end}
#hs-banner-parent :is(#hs-eu-confirmation-button-group,#hs-eu-opt-in-buttons,#hs-modal-footer-container){display:flex;flex-wrap:wrap;justify-content:center;gap:.5em}
#hs-banner-parent #hs-eu-opt-in-buttons{flex-grow:1}
#hs-banner-parent :is(#hs-eu-confirmation-button-group,#hs-modal-footer) button{display:flex;flex:1;align-items:center;justify-content:center;min-width:11em;height:3.3em;border-radius:${color("button-corners", "3em")};cursor:pointer}
#hs-banner-parent #hs-eu-confirmation-button{border:1px solid ${color("accept-border-color", accent)};background:${color("accept-color", accent)};color:${color("accept-text-color", "#fff")}}
#hs-banner-parent #hs-eu-decline-button{border:1px solid ${color("decline-border-color", accent)};background:${color("decline-color", "#fff")};color:${color("decline-text-color", accent)}}
#hs-banner-parent #hs-eu-cookie-settings-button{color:${color("settings-text-color", accent)};font-weight:800;text-decoration:underline}
@media print{#hs-banner-parent{display:none!important}}`;

const modalSize = color("modal-font-size", "14px");
const modalInk = color("modal-category-text-color", ink);
const switchOff = color("modal-toggle-off-color", "#f1f1f1");
const switchOn = color("modal-toggle-on-color", accent);
const row = color("modal-cateogry-color", "#fff");

export const bannerStyle = reset + notice;
export const modalStyle = `
#hs-banner-parent #hs-modal{position:fixed;inset:0;z-index:${front + 1};display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.28)}
#hs-banner-parent #hs-modal-content{position:absolute;display:flex;flex-direction:column;gap:1.1em;width:min(${color("modal-width", "50.3em")},100%);max-height:80%;padding:${color("modal-padding", "2.2em")};border-radius:${color("modal-corners", "12px")};box-shadow:0 8px 28px rgba(0,0,0,.28);background:${color("modal-color", paper)};color:${color("modal-text-color", ink)};font:400 ${modalSize}/1.75em ${color("font-family", '"Lato"')},sans-serif}
#hs-banner-parent #hs-modal-header-container{display:flex;justify-content:flex-end}
#hs-banner-parent #hs-modal-close-button svg{width:${modalSize};height:${modalSize};color:${color("modal-text-color", ink)}}
#hs-banner-parent #hs-modal-body{overflow:auto}
#hs-banner-parent :is(#hs-modal-body-container,#hs-categories-container){position:relative;display:flex;flex-direction:column;gap:1.1em}
#hs-banner-parent #hs-modal-introduction span{font-size:1.3em;font-weight:800}
#hs-banner-parent .hs-category-row{display:flex;flex-direction:column;padding:2em;border-radius:${color("modal-category-corners", color("modal-corners", "12px"))};background:${row}}
#hs-banner-parent .hs-category-row-header{display:flex;align-items:center;justify-content:space-between}
#hs-banner-parent .hs-category-label{display:flex;flex-grow:1;gap:1.1em;align-items:center;color:${modalInk};font-weight:800;cursor:pointer}
#hs-banner-parent .hs-always-active-label{color:${modalInk}}
#hs-banner-parent .description-accordion-arrow{width:${modalSize};height:${modalSize};color:${modalInk};transition:transform .2s}
#hs-banner-parent .description-accordion-arrow.rotated{transform:rotate(90deg)}
#hs-banner-parent .hs-category-description{overflow:hidden;visibility:hidden;transition:max-height .2s}
#hs-banner-parent .hs-category-description.visible{color:${modalInk};visibility:visible}
#hs-banner-parent .hs-toggle-switch{position:relative;width:calc(3.4em + 6px);height:calc(1.7em + 6px);border:3px solid ${switchOff};border-radius:1.7em;background-color:${switchOff};transition:background-color .2s,border-color .2s}
#hs-banner-parent .hs-toggle-switch.hs-toggle-selected-flag{border-color:${switchOn};background-color:${switchOn}}
#hs-banner-parent .hs-toggle-switch-nob{position:absolute;left:0;width:1.7em;height:1.7em;border-radius:inherit;box-shadow:0 2px 5px rgba(0,0,0,.3);background:${row};transition:left .5s}
#hs-banner-parent .hs-toggle-selected-flag .hs-toggle-switch-nob{left:50%}
#hs-banner-parent .hs-toggle-switch-input{position:absolute;inset:0;width:100%!important;height:100%;appearance:none;cursor:pointer}
#hs-banner-parent #hs-modal-footer{display:flex;justify-content:flex-end}
#hs-banner-parent #hs-modal-footer button{border-radius:${color("modal-button-corners", "3em")}}
#hs-banner-parent #hs-modal-accept-all{border:1px solid ${color("modal-accept-border-color", accent)};background:${color("modal-accept-color", accent)};color:${color("modal-accept-text-color", paper)}}
#hs-banner-parent #hs-modal-decline-all{border:1px solid ${color("modal-decline-border-color", color("modal-accept-border-color", accent))};background:${color("modal-decline-color", color("modal-accept-color", accent))};color:${color("modal-decline-text-color", color("modal-accept-text-color", paper))}}
#hs-banner-parent #hs-modal-save-settings{border:1px solid ${color("modal-save-border-color", accent)};background:${color("modal-save-color", paper)};color:${color("modal-save-text-color", accent)}}`;
