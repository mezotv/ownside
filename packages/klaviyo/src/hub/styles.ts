import { chatStyles } from "./chat-styles.js";
import { guideStyles } from "./guide-styles.js";
import { pageStyles } from "./page-styles.js";
import { widgetStyles } from "./widget-styles.js";

/** The styles of the hub. Merchants can change them through the kl-hub classes. */
const base = `
:root{--atlas-text-negative:#be2119;--atlas-text-positive:#366d12;--atlas-text-placeholder:#747576;--atlas-border-focus:#41a1e6;--atlas-focus-outline-color:rgba(65,161,230,.2);--atlas-font-size-tiny:12px;--atlas-font-size-small:14px;--atlas-font-size-normal:16px}
#k-hub{position:fixed;top:0;z-index:2147483646}
.kl-hub-drawer,.kl-hub-drawer *,.kl-hub-launcher-container *,.kl-hub-toast,.kl-hub-toast *,.k-reset,.k-reset *,.k-placed *{box-sizing:border-box;-webkit-font-smoothing:antialiased}
.kl-hub-text,.kl-hub-button,.kl-hub-input,.kl-hub-unstyled-button,.kl-hub-list,.kl-hub-select{margin:0;letter-spacing:normal;text-transform:none;font-family:var(--atlas-font-family)}
.kl-hub-text{color:var(--atlas-text-primary);font-weight:var(--atlas-font-weight-normal)}
.kl-hub-heading{color:var(--atlas-heading-text-primary);font-family:var(--atlas-heading-font-family);font-weight:var(--atlas-font-weight-heading)}
.kl-hub-h1{font-size:40px;line-height:48px}
.kl-hub-h2{font-size:32px;line-height:40px}
.kl-hub-h3{font-size:24px;line-height:32px}
.kl-hub-h4{font-size:18px;line-height:24px}
.kl-hub-h5{font-size:16px;line-height:24px}
.kl-hub-p-large{font-size:18px;line-height:28px}
.kl-hub-p-normal,.kl-hub-text-inline-normal{font-size:var(--atlas-font-size-normal);line-height:24px}
.kl-hub-p-small,.kl-hub-text-inline-small{font-size:var(--atlas-font-size-small);line-height:20px}
.kl-hub-p-tiny,.kl-hub-text-inline-tiny{font-size:var(--atlas-font-size-tiny);line-height:16px}
.k-secondary{color:var(--atlas-text-secondary)}
.k-strong{font-weight:500}
.k-negative{color:var(--atlas-text-negative)}
.k-center{text-align:center}
.k-lines{white-space:pre-line}
.k-clip{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.k-clamp{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.k-struck{text-decoration:line-through}
.kl-hub-link{color:var(--atlas-text-primary);text-decoration:underline}
.kl-hub-icon{display:inline-flex;flex:none;line-height:0}
.k-stack{display:flex;flex-direction:column}
.k-row{display:flex;align-items:center}
.k-row[hidden]{display:none}
.k-top{align-items:flex-start}
.k-between{justify-content:space-between}
.k-wrap{flex-wrap:wrap}
.k-grow{flex:1;min-width:0}
.k-gap-4{gap:4px}.k-gap-8{gap:8px}.k-gap-12{gap:12px}.k-gap-16{gap:16px}.k-gap-20{gap:20px}.k-gap-24{gap:24px}
.k-contents{display:contents}
.k-hidden{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}
.k-divider{height:1px;border:0;margin:0;background:var(--atlas-overlay-medium)}
.kl-hub-button{--k-color:var(--atlas-button-primary);--k-fill:transparent;--k-line:var(--atlas-button-primary);display:inline-flex;align-items:center;justify-content:center;gap:4px;position:relative;min-height:0;cursor:pointer;border:1px solid var(--k-line);background:var(--k-fill);color:var(--k-color);border-radius:var(--atlas-button-border-radius-normal);font-size:16px;font-weight:500;line-height:24px;padding:7px 12px;text-align:center;text-decoration:none;text-transform:var(--atlas-button-text-transform);appearance:none;user-select:none}
.kl-hub-button::after{content:"";position:absolute;inset:0;border-radius:inherit;background:var(--atlas-overlay-light);opacity:0;pointer-events:none;transition:opacity 150ms linear}
.kl-hub-button:not(:disabled):hover::after{opacity:1}
.kl-hub-button:focus-visible,.kl-hub-unstyled-button:focus-visible,.kl-hub-select:focus-visible,.k-press:focus-visible{outline:3px solid var(--atlas-focus-outline-color);outline-offset:0}
.kl-hub-button-primary{--k-color:var(--atlas-text-primary-inverse);--k-fill:var(--atlas-button-primary)}
.kl-hub-button-tertiary{border-width:0}
.kl-hub-button-tertiary::after{display:none}
.kl-hub-button-flat{--k-color:var(--atlas-text-primary);--k-line:var(--atlas-overlay-medium)}
.kl-hub-button:disabled{cursor:unset;pointer-events:none;border-color:var(--atlas-overlay-medium);background:var(--atlas-overlay-medium);color:var(--atlas-overlay-heavy)}
.kl-hub-button-secondary:disabled{background:none}
.k-small.kl-hub-button{font-size:14px;line-height:20px;padding:5px 12px;border-radius:var(--atlas-button-border-radius-small)}
.k-tiny.kl-hub-button{font-size:12px;line-height:16px;padding:3px 8px;border-radius:var(--atlas-button-border-radius-tiny)}
.k-full{width:100%}
.kl-hub-button-icon{--k-color:var(--atlas-text-primary);width:40px;height:40px;flex:none;padding:0;border-width:0}
.k-small.kl-hub-button-icon{width:32px;height:32px;padding:0}
.k-tiny.kl-hub-button-icon{width:24px;height:24px;padding:0}
.k-round.kl-hub-button-icon{border-radius:50%}
.k-accent.kl-hub-button-icon{--k-color:var(--atlas-button-primary)}
.k-turn.kl-hub-button-icon{border:1px solid var(--atlas-overlay-medium);border-radius:50%}
.k-turn.kl-hub-button-icon:disabled{background:none}
.k-heart.kl-hub-button-icon{--k-color:var(--atlas-favorites-hub-icon-color)}
.kl-hub-unstyled-button{border:0;padding:0;background:none;color:var(--atlas-text-primary);font-size:16px;line-height:normal;cursor:pointer;text-align:start;appearance:none}
.kl-hub-input{display:block;width:100%;height:auto;min-height:0;border:1px solid var(--atlas-border-dark);border-radius:var(--atlas-input-border-radius-normal);background:var(--atlas-background-content);color:var(--atlas-text-primary);font-size:16px;font-weight:var(--atlas-font-weight-normal);line-height:24px;padding:7px 12px;box-shadow:none;appearance:none}
.kl-hub-input:disabled{border:0;background:var(--atlas-overlay-light)}
.kl-hub-input.kl-hub-input:focus{border-color:var(--atlas-border-focus);outline:none}
.kl-hub-input::placeholder{color:var(--atlas-text-placeholder)}
.kl-hub-input[aria-invalid=true]{border-color:#cc3c28;animation:k-shake 300ms ease-in-out}
.kl-hub-select{display:flex;align-items:center;gap:4px;position:relative;border:1px solid var(--atlas-overlay-heavy);border-radius:var(--atlas-input-border-radius-normal);background:var(--atlas-background-content);color:var(--atlas-text-primary);cursor:pointer;line-height:24px;padding:7px 12px;width:100%}
.k-options{position:absolute;inset:calc(100% + 4px) 0 auto;z-index:5;max-height:240px;overflow-y:auto;margin:0;padding:4px;list-style:none;background:var(--atlas-background-content);border:1px solid var(--atlas-overlay-medium);border-radius:var(--atlas-input-border-radius-normal);box-shadow:0 8px 24px rgba(55,63,71,.16)}
.k-options.k-up{inset:auto 0 calc(100% + 4px)}
.k-options li{padding:8px 12px;border-radius:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.k-options li:hover,.k-options li.k-active{background:var(--atlas-overlay-light)}
.k-options li[aria-disabled=true]{opacity:.5}
.k-check{display:flex;align-items:flex-start;gap:8px;padding:4px 0}
.kl-hub-checkbox{display:flex;position:relative;flex:none;align-items:center;justify-content:center;width:20px;height:20px;border:2px solid var(--atlas-border-dark);border-radius:4px;background:#fff;color:#fff}
.kl-hub-checkbox:has(:checked){background:var(--atlas-primary-color);border-color:var(--atlas-primary-color)}
.kl-hub-checkbox:focus-within{outline:2px solid var(--atlas-primary-color);outline-offset:2px}
.kl-hub-checkbox__input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
.kl-hub-card{display:block;width:100%;overflow:clip;border:1px solid var(--atlas-overlay-medium);border-radius:var(--atlas-card-border-radius-small);background:var(--atlas-background-content);color:var(--atlas-text-primary);text-align:initial;text-decoration:none;font-family:var(--atlas-font-family)}
.k-pad{padding:12px}
.k-pad+.k-pad{padding-top:0}
.k-press{cursor:pointer}
.k-press:hover{border-color:var(--atlas-primary-color)}
.k-dashed{border-style:dashed}
.kl-hub-list{list-style:none;padding:0;width:100%}
.kl-hub-list-item{list-style:none;margin:0}
.kl-hub-list-item:not(:last-child),.k-contents:not(:last-child)>.kl-hub-list-item{border-bottom:1px solid var(--atlas-border-light)}
.kl-hub-list-item-button{display:flex;align-items:center;gap:12px;width:100%;padding:16px;border:0;background:none;color:var(--atlas-text-primary);cursor:pointer;font-family:var(--atlas-font-family);text-align:start;text-decoration:none}
.kl-hub-list-item-button:hover{background:var(--atlas-overlay-light)}
.kl-hub-img{display:block;object-fit:cover;border-radius:var(--atlas-thumbnail-border-radius)}
.kl-hub-chip{display:inline-flex;align-items:center;gap:4px;padding:4px;border-radius:var(--atlas-chip-border-radius);background:var(--atlas-overlay-light);color:var(--atlas-text-primary);font-family:var(--atlas-font-family);font-size:14px;line-height:20px}
.k-empty{display:flex;flex-direction:column;align-items:center;gap:12px;padding:24px 16px;border:1px dashed var(--atlas-overlay-medium);border-radius:var(--atlas-card-border-radius-small);text-align:center}
.k-empty>.k-disc svg{opacity:.15}
.k-section-head svg{stroke-width:2.8}
.k-empty>.kl-hub-p{width:100%;opacity:.5}
.k-disc{display:flex;align-items:center;justify-content:center;width:64px;height:64px;border-radius:50%;background:var(--atlas-overlay-light)}
.k-blank{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;min-height:100%;padding:24px 16px;text-align:center}
.k-no-cart{justify-content:flex-start;gap:16px;padding-top:97px}
.k-no-cart>.k-disc{width:72px;height:72px;margin-bottom:8px;color:var(--atlas-overlay-medium)}
.k-no-cart .kl-hub-heading{opacity:.5}
.k-bone{display:block;border-radius:8px;background:linear-gradient(90deg,var(--atlas-loading-skeleton-color) 40%,var(--atlas-loading-skeleton-highlight-color) 50%,var(--atlas-loading-skeleton-color) 60%) 0/300% 100%;animation:k-shimmer 1.5s linear infinite}
.k-spinner{width:24px;height:24px;border:2px solid var(--atlas-overlay-medium);border-top-color:currentColor;border-radius:50%;animation:k-turn 800ms linear infinite}
.k-meter{height:8px;border-radius:var(--atlas-progress-bar-border-radius);background:var(--atlas-overlay-light);width:100%}
.k-meter>span{display:block;height:100%;border-radius:inherit;background:var(--atlas-text-primary);transition:width 300ms ease-out}
.k-steps{display:flex;gap:8px;width:100%}
.k-steps>div{flex:1;height:4px;border-radius:2px;background:var(--atlas-overlay-medium)}
.k-steps>.k-done{background:var(--atlas-text-primary)}
.k-carousel{display:flex;gap:12px;width:100%;overflow:auto hidden;padding:0 16px;scroll-behavior:smooth;scrollbar-width:none;scroll-padding:0 16px}
.k-carousel>*{flex:none}
`;
const shell = `
.kl-hub-modal-veil{position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,0);transition:background-color 250ms}
.kl-hub-modal-veil--opened{background:rgba(0,0,0,.5)}
.k-through{pointer-events:none}
.k-through>*{pointer-events:auto}
.kl-hub-drawer{--k-header:56px;position:absolute;top:0;height:100%;width:400px;max-width:90%;overflow:hidden;background:var(--atlas-background-main);color:var(--atlas-text-primary);font-size:16px;outline:none;transition:transform 250ms ease-out}
.k-right{right:0}
.k-left{left:0}
.k-right:not(.k-open){transform:translateX(100%)}
.k-left:not(.k-open){transform:translateX(-100%)}
.k-floating{top:16px;bottom:16px;height:auto;border-radius:var(--atlas-drawer-inset-border-radius)}
.k-floating.k-right{right:16px}
.k-floating.k-left{left:16px}
.k-floating.k-right:not(.k-open){transform:translateX(calc(100% + 16px))}
.k-floating.k-left:not(.k-open){transform:translateX(calc(-100% - 16px))}
.k-grows.k-floating{transition:none;transform:none;animation:k-grow 300ms cubic-bezier(.34,1.15,.64,1) both}
.k-grows.k-floating:not(.k-open){transform:none;animation:k-shrink 300ms cubic-bezier(.6,0,.4,1) both}
.k-grow-left{transform-origin:left center}
.k-grow-right{transform-origin:right center}
.k-grow-bottom-start{transform-origin:bottom left}
.k-grow-bottom-end{transform-origin:bottom right}
.k-window{top:max(16px,calc(100% - 784px));border:1px solid var(--atlas-overlay-medium);box-shadow:0 8px 24px rgba(55,63,71,.16)}
.k-sheet{inset:0;height:100%;width:100%;max-width:100%;border-radius:0}
.k-sheet:not(.k-open){transform:translateY(100%)}
.kl-hub-drawer__header{position:relative;z-index:2;display:flex;align-items:center;justify-content:space-between;height:var(--k-header);padding:8px;background:var(--atlas-background-main);font-family:var(--atlas-font-family)}
.k-title{position:relative;flex:1;min-width:0;overflow:hidden;padding-inline-start:12px}
.kl-hub-drawer__content{position:relative;height:calc(100% - var(--k-header));overflow:clip}
.kl-hub-drawer:has([data-kl-drawer-hide-header]) .kl-hub-drawer__header{display:none}
.kl-hub-drawer:has([data-kl-drawer-hide-header]) .kl-hub-drawer__content{height:100%}
.k-page{position:absolute;inset:0;display:flex;flex-direction:column;background:var(--atlas-background-main)}
.k-scroll{position:relative;flex:1;min-height:0;overflow-y:auto}
.k-from-right{animation:k-from-right 300ms cubic-bezier(.4,0,.2,1)}
.k-from-left{animation:k-from-left 300ms cubic-bezier(.4,0,.2,1)}
.k-to-right{animation:k-to-right 300ms cubic-bezier(.4,0,.2,1) forwards}
.k-to-left{animation:k-to-left 300ms cubic-bezier(.4,0,.2,1) forwards}
.k-to-back{opacity:0;transition:opacity 300ms}
.k-over{z-index:3;box-shadow:-4px 0 8px rgba(0,0,0,.1)}
.k-bar{position:relative;z-index:1;padding:16px;border-top:1px solid var(--atlas-overlay-light);background:var(--atlas-background-content)}
.kl-hub-tabs{position:relative}
.kl-hub-tabs__tablist{display:flex;gap:4px;padding:4px;border:1px solid var(--atlas-overlay-medium);border-radius:var(--atlas-tabs-border-radius);background:var(--atlas-background-content)}
.kl-hub-tabs__indicator{position:absolute;top:5px;bottom:5px;border-radius:var(--atlas-button-border-radius-normal);background:var(--atlas-button-primary);transition:left 150ms linear}
.kl-hub-tab{flex:1;min-width:0;padding:7px 4px;text-transform:none}
.kl-hub-tab--active{--k-color:var(--atlas-text-primary-inverse)}
.k-icons.k-bar{padding-top:4px}
.k-icons .kl-hub-tabs__tablist{padding:0;border:0}
.k-icons .kl-hub-tab{--k-color:var(--atlas-text-primary);align-items:flex-start;height:52px;padding-top:11px}
.k-badge{position:absolute;top:4px;right:4px;width:12px;height:12px;border-radius:50%;background:var(--atlas-button-primary)}
.kl-hub-launcher-container{position:fixed;display:flex;align-items:center;justify-content:center;z-index:2147483646;animation:k-appear 250ms ease-out}
.k-at-left{left:var(--atlas-widget-side-spacing);bottom:50%}
.k-at-right{right:var(--atlas-widget-side-spacing);bottom:50%}
.k-at-bottom-start{left:var(--atlas-widget-side-spacing);bottom:var(--atlas-widget-bottom-spacing)}
.k-at-bottom-end{right:var(--atlas-widget-side-spacing);bottom:var(--atlas-widget-bottom-spacing)}
.kl-hub-launcher{position:relative;display:flex;align-items:center;justify-content:center;width:48px;height:48px;margin:0;padding:0;border:0;cursor:pointer;background:var(--k-launcher);color:var(--k-launcher-icon);border-radius:var(--atlas-widget-starting-radius);box-shadow:0 0 0 1px rgba(55,63,71,.04),0 4px 4px 0 rgba(55,63,71,.08),0 8px 24px 0 rgba(55,63,71,.08);font-size:16px;font-family:var(--atlas-font-family);transition:opacity 200ms ease,width 250ms ease-out}
.kl-hub-launcher:hover{opacity:.6}
.k-launcher-image{width:24px;height:24px;border-radius:0;background:none;object-fit:contain}
.k-bounce{animation:k-bounce 250ms ease-out}
.k-news{position:absolute;top:0;right:0;width:10px;height:10px;border-radius:50%;background:#cc3c28;animation:k-pulse 1.5s ease-in-out infinite}
.kl-hub-launcher-container:not(.k-at-start){flex-direction:column;align-items:flex-end}
.k-at-start{flex-direction:column;align-items:flex-start}
.k-launcher-place{position:relative}
.kl-hub-launcher.k-wide{width:min(var(--k-wide,330px),calc(100vw - 48px));height:52px;background:var(--atlas-background-main);overflow:hidden;animation:k-widen 700ms cubic-bezier(.25,.46,.45,1.1)}
.kl-hub-launcher.k-wide.k-leaves{width:48px;height:48px;transition:width 700ms ease-out,height 700ms ease-out}
.k-leaves>*{opacity:0;transition:opacity 200ms ease-out}
.kl-hub-launcher.k-shows-favorites{height:76px}
.kl-hub-launcher.k-offers{align-items:stretch;height:auto;cursor:default;overflow:visible}
.kl-hub-launcher.k-offers:hover{opacity:1}
.k-banner,.k-added,.k-offer{color:var(--atlas-text-primary)}
.k-banner{display:flex;align-items:center;gap:12px;width:100%;min-width:0;padding:12px;text-align:start}
.k-banner-text{display:flex;flex:1;flex-direction:column;gap:2px;min-width:0;font-weight:500;line-height:1.2}
.k-banner-text>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.k-banner-sender{font-size:12px}
.k-banner-words{font-size:13px}
.k-added{display:flex;align-items:center;width:100%;padding:8px 8px 8px 16px;overflow:hidden}
.k-tally{padding-inline-end:4px;font-size:24px;font-weight:700}
.k-added-picture{flex:none;width:60px;height:60px;margin-inline-start:8px}
.k-is-new{margin-inline-start:14px;animation:k-appear 350ms 600ms ease-out backwards}
.k-alert{position:absolute;inset:-30px 0 auto;z-index:1;display:flex;align-items:center;justify-content:center;gap:5px;height:37px;padding:8px 12px;overflow:hidden;border:1px solid var(--atlas-border-light);border-radius:8px 8px 0 0;background:var(--atlas-background-content);color:var(--atlas-text-primary);font-family:var(--atlas-font-family);font-size:14px;line-height:1.4;white-space:nowrap;cursor:pointer;animation:k-rise 400ms ease-out}
.k-offer{position:relative;width:100%;padding:12px;text-align:start}
.k-offer-main{display:flex;align-items:center;gap:12px;margin-bottom:12px}
.k-offer-picture{position:relative;flex:none;width:80px;height:80px}
.k-offer .k-corner.kl-hub-button{position:absolute;top:4px;right:4px}
.k-offer-close.kl-hub-button{position:absolute;top:4px;right:4px;--k-color:var(--atlas-overlay-heavy)}
.k-offer-variants{display:flex;align-items:center;gap:8px;margin-bottom:12px}
.k-offer-variants .kl-hub-select{flex:1;min-width:0}
.k-offer-buttons{display:flex;align-items:center}
.k-offer-heart{display:none;margin-inline-start:8px}
@media (max-width:640px){.k-offer{display:flex;align-items:center;gap:8px}.k-offer-picture,.k-offer-price,.k-offer:has(.k-offer-variants) .k-offer-main{display:none}.k-offer-main{flex:0 0 calc(100% - 40px);min-width:0;margin:0}.k-offer-variants{flex:1;min-width:0;margin:0}.k-offer .k-corner.kl-hub-button{position:absolute;top:4px;right:4px}
.k-offer-close.kl-hub-button{position:static;order:1}.k-offer-heart{display:block}.k-offer-buttons{flex:1 0 100%;order:2}.k-offer{flex-wrap:wrap;gap:12px 8px}.k-offer-variants{flex:0 0 100%}.k-offer-heart .kl-hub-button{width:32px;height:32px;border:1px solid var(--atlas-button-primary);border-radius:var(--atlas-button-border-radius-small)}}
.k-quick{display:flex;flex-direction:column-reverse;width:330px;max-width:calc(100vw - 32px);margin-bottom:12px;align-items:flex-end;transition:gap 350ms}
.k-at-start .k-quick{align-items:flex-start}
.k-quick>.kl-hub-button{z-index:3;width:100%;text-align:center;transition:all 350ms cubic-bezier(.4,0,.2,1)}
.k-quick:not(:hover,:focus-within)>.kl-hub-button:nth-child(2){z-index:2;width:90%;opacity:.9;color:transparent;transform:translateY(75%)}
.k-quick:not(:hover,:focus-within)>.kl-hub-button:nth-child(3){z-index:1;width:80%;opacity:.5;color:transparent;transform:translateY(150%)}
.k-quick:not(:hover,:focus-within)>.kl-hub-button:nth-child(n+2)>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.k-quick:is(:hover,:focus-within){gap:12px}
.k-toasts{position:fixed;right:16px;bottom:16px;z-index:2147483647}
.kl-hub-toast{display:flex;align-items:center;gap:8px;min-width:374px;max-width:calc(100vw - 32px);padding:12px;border-radius:var(--atlas-toast-border-radius);background:var(--atlas-background-content);color:var(--atlas-text-primary);box-shadow:0 8px 24px rgba(55,63,71,.24);animation:k-appear 250ms ease-out}
`;
const pages = `
.kl-hub-summary{display:flex;flex-direction:column;gap:24px;padding-bottom:24px}
.kl-hub-summary__top{display:flex;flex-direction:column;gap:20px;padding:16px 16px 0}
.kl-hub-summary__top.k-flush{padding-top:0}
.k-login{display:flex;flex-direction:column;width:100%}
.k-login>.kl-hub-heading{margin-bottom:24px}
.k-login>.k-contents>.k-gifts{display:flex;align-items:center;gap:4px;margin:0 0 20px;color:var(--atlas-button-primary);font-family:var(--atlas-font-family)}
.k-login form{display:flex;flex-direction:column}
.k-login .k-problem{margin-top:8px}
.k-login .k-send{margin-top:8px}
.k-login .k-check{padding:12px 0 4px}
.k-login .k-policy{margin-top:12px}
.k-login .kl-hub-select{margin-top:8px}
.k-field{margin-top:4px}
.k-code .k-problem{margin-top:12px}
.k-code{display:flex;flex-direction:column;align-items:center;padding:16px;text-align:center}
.k-digits{display:flex;justify-content:center;gap:10px;margin-top:16px}
.k-digits .kl-hub-input{width:71px;height:96px;border-radius:12px;font-size:32px;line-height:40px;text-align:center}
.kl-hub-summary-section{display:flex;flex-direction:column;gap:16px;padding:16px 16px 0}
.k-sections{display:flex;flex-direction:column;gap:24px}
.k-section-head{display:flex;align-items:center;gap:4px;align-self:flex-start}
.k-bleed{margin:0 -16px;width:auto}

.k-body{display:flex;flex-direction:column;gap:24px;padding:16px 16px 24px}
.k-body:has(>.k-dashed){padding-top:24px}
.k-square{width:100%;aspect-ratio:1;height:auto}
.k-order{flex:none;width:300px}
.k-thumbs{display:flex;gap:8px}
.k-thumb{width:48px;height:48px;flex:none}
.k-more{display:flex;align-items:center;justify-content:center;width:48px;height:48px;border-radius:var(--atlas-thumbnail-border-radius);background:var(--atlas-overlay-light)}
.k-totals{display:grid;grid-template-columns:1fr auto;gap:4px 16px}
.k-cover{width:100%;height:184px;object-fit:cover;display:block}
.k-panel{position:absolute;inset:auto 0 0;padding:24px;border:1px solid var(--atlas-overlay-medium);border-radius:var(--atlas-card-border-radius-normal) var(--atlas-card-border-radius-normal) 0 0;background:var(--atlas-background-main)}
.k-shade{position:absolute;inset:0;z-index:4;background:rgba(0,0,0,.15)}
.k-frame{width:100%;border:0;min-height:320px}
@keyframes k-shake{25%{transform:translateX(-4px)}75%{transform:translateX(4px)}}
@keyframes k-shimmer{from{background-position:100% 0}to{background-position:0 0}}
@keyframes k-turn{to{transform:rotate(1turn)}}
@keyframes k-pulse{50%{opacity:.35}}
@keyframes k-appear{from{opacity:0;transform:scale(.8)}}
@keyframes k-widen{from{width:48px;height:48px}}
@keyframes k-rise{from{opacity:0;transform:translateY(30px)}}
@keyframes k-bounce{50%{transform:scale(1.12)}}
@keyframes k-grow{from{opacity:0;transform:scale(.12)}}
@keyframes k-shrink{to{opacity:0;transform:scale(.12)}}
@keyframes k-from-right{from{transform:translateX(100%)}}
@keyframes k-from-left{from{transform:translateX(-100%)}}
@keyframes k-to-right{to{transform:translateX(100%)}}
@keyframes k-to-left{to{transform:translateX(-100%)}}
.k-toast-good{color:#3b7d0a}
@media (max-width:480px){.kl-hub-toast{min-width:0}}
@media (pointer:coarse){.kl-hub-input{font-size:16px}}
@media (prefers-reduced-motion:reduce){.kl-hub-drawer,.kl-hub-drawer *,.kl-hub-launcher-container,.kl-hub-toast{animation:none!important;transition:none!important}}
`;
export const styles =
  base + shell + pages + pageStyles + chatStyles + widgetStyles + guideStyles;
