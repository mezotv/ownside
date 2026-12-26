/** Forms, choices and the panel that slides up. */
const forms = `
.k-problem:empty{display:none}
.k-labeled{display:flex;flex-direction:column;gap:4px;margin-bottom:16px}
.k-sheet-body{flex:1;padding:24px 16px}
.k-wide-fields .k-labeled{gap:0;margin-bottom:24px}
.k-wide-fields .k-sheet-body{padding-block:32px}
.k-wide-fields .k-sheet-actions{padding-block:24px}
.kl-hub-label{font-size:14px;line-height:20px}
.k-pop{position:fixed;inset:auto;margin:0;border:0;z-index:10;box-sizing:border-box;max-height:min(480px,80vh);overflow-y:auto;padding:12px;border-radius:var(--atlas-button-border-radius-normal);background:var(--atlas-background-content);color:var(--atlas-text-primary);box-shadow:0 0 0 1px rgba(55,63,71,.04),0 8px 24px rgba(55,63,71,.16)}
.k-picker{display:flex;flex-direction:column;gap:8px;width:274px;max-width:100%}
.k-picker .k-mini{width:80px;height:80px}
.k-choices{padding:8px 0;border:solid var(--atlas-overlay-medium);border-width:1px 0}
.kl-hub-radio-group{display:flex;flex-wrap:wrap;gap:4px;margin:0;padding:0;border:0}
.kl-hub-radio-group legend{padding:0;margin-bottom:4px}
.kl-hub-radio-button{position:relative;display:inline-flex;align-items:center;justify-content:center;padding:6px 12px;border-radius:var(--atlas-button-border-radius-small);background:var(--atlas-overlay-light);color:var(--atlas-text-primary);cursor:pointer;font-family:var(--atlas-font-family);font-size:14px;line-height:20px;transition:background-color 100ms}
.kl-hub-radio-button input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
.kl-hub-radio-button:has(:checked){background:var(--atlas-overlay-heavy);color:var(--atlas-text-primary-inverse)}
.kl-hub-radio-button:focus-within{outline:3px solid var(--atlas-focus-outline-color)}
.k-gone{text-decoration:line-through}
.kl-hub-swatch-radio-button{width:32px;height:32px;padding:0;overflow:hidden;border:1px solid var(--atlas-overlay-medium);border-radius:50%}
.kl-hub-swatch-radio-button:has(:checked){border:2px solid var(--atlas-button-primary)}
.k-swatch{position:absolute;inset:0;width:100%;height:100%;border-radius:0}
.k-gone .k-swatch{opacity:.5}
.k-phone{gap:8px}
.k-phone>*{flex:1}
.k-phone>.k-country{flex:none;width:90px}
.k-sheet-form{display:flex;flex-direction:column;min-height:100%}
.k-sheet-actions{position:sticky;bottom:0;display:flex;flex-direction:column;gap:12px;padding:16px;border-top:1px solid var(--atlas-overlay-light);background:var(--atlas-background-content)}
.k-notice{padding:16px 16px 0}
.k-inline.kl-hub-toast{min-width:0;max-width:none;width:100%}
.k-consent{margin-top:32px;padding:32px;border:1px solid var(--atlas-border-light);border-radius:12px;background:var(--atlas-background-content)}
.k-days{display:flex;align-items:center;overflow:hidden;border:1px solid var(--atlas-border-dark);border-radius:var(--atlas-input-border-radius-normal);background:var(--atlas-background-content)}
.k-days:focus-within{border-color:var(--atlas-border-focus)}
.k-days .kl-hub-input{flex:1;min-width:0;border:0;background:none;font-variant-numeric:tabular-nums}
.k-days>span{padding-right:8px;font:400 16px/1 var(--atlas-font-family)}
.k-steppers{display:flex;flex-direction:column;border-left:1px solid var(--atlas-border-dark)}
.k-steppers button{display:flex;flex:1;align-items:center;justify-content:center;min-height:16px;padding:0 8px;border:0;background:none;color:var(--atlas-text-primary);cursor:pointer}
.k-panel-actions{padding-top:12px}
.k-spaced{margin-bottom:12px}
.k-panel>.kl-hub-heading.k-spaced{margin-bottom:16px}
.kl-hub-input-range{--k-track:linear-gradient(to right,var(--atlas-button-primary) var(--kl-local-progress),transparent var(--kl-local-progress));width:100%;height:10px;margin:0;border-radius:4px;background:var(--atlas-overlay-light);appearance:none;cursor:pointer;outline:none}
.kl-hub-input-range::-webkit-slider-runnable-track{height:10px;border-radius:4px;background:var(--k-track)}
.kl-hub-input-range::-moz-range-track{height:10px;border-radius:4px;background:var(--k-track)}
.kl-hub-input-range::-webkit-slider-thumb{width:24px;height:24px;margin-top:-8px;border:1px solid var(--atlas-overlay-medium);border-radius:50%;background:#fff;appearance:none}
.kl-hub-input-range::-moz-range-thumb{width:24px;height:24px;border:1px solid var(--atlas-overlay-medium);border-radius:50%;background:#fff}
`;
/** Products with their pictures, prices and buttons. */
const goods = `
.k-goods{display:flex;gap:12px}
.k-goods-vertical{flex-direction:column;gap:8px;width:165px;height:100%}
.k-goods-mini{align-items:center}
.k-goods-image{position:relative;flex:none;line-height:0}
.k-goods .kl-hub-product-info__thumbnail,.k-goods-image>.k-bone{border:1px solid var(--atlas-border-light)}
.k-goods-horizontal .kl-hub-product-info__thumbnail,.k-goods-horizontal .k-goods-image{width:110px;height:140px}
.k-goods-vertical .kl-hub-product-info__thumbnail,.k-goods-vertical .k-goods-image{width:165px;height:210px}
.k-goods-mini .kl-hub-product-info__thumbnail,.k-goods-mini .k-goods-image{width:80px;height:80px}
.k-goods-image .k-heart{position:absolute;top:4px;right:4px}
.k-goods-main{display:flex;flex:1;flex-direction:column;justify-content:space-between;min-width:0}
.k-goods-text{display:flex;flex:1;flex-direction:column;justify-content:center}
.k-goods-vertical .k-goods-text{justify-content:flex-start}
.k-goods-main>.kl-hub-button{margin-top:8px}
.k-goods-horizontal .k-goods-main>.kl-hub-button{margin-top:0}
.k-goods-card{width:300px}
.k-one{-webkit-line-clamp:1}
.k-quiet{text-decoration:none}
.k-quiet:hover{text-decoration:underline}
.k-sale{color:var(--atlas-primary-color)}
.kl-hub-rating{display:flex;align-items:center}
.kl-hub-rating>.kl-hub-rating__count{font-size:14px;line-height:20px}
.kl-hub-rating__stars>.kl-hub-icon svg{color:var(--atlas-text-primary);opacity:.08}
.kl-hub-rating__stars{position:relative;height:20px;margin-right:8px;color:var(--atlas-border-light);white-space:nowrap}
.k-stars-filled{position:absolute;top:0;overflow:hidden;color:var(--atlas-primary-color);white-space:nowrap}
.k-goods-list{display:flex;flex-direction:column;gap:24px;padding:0 16px 16px}
.k-still{overflow:hidden}
.k-goods-slot{flex:none}
.k-slot-horizontal{width:300px}
`;
/** The parts that lists and cards share. */
const lists = `
.k-bold{font-weight:700}
.k-often{font-size:var(--atlas-font-size-large)}
.k-accent{color:var(--atlas-button-primary)}
.k-positive{color:var(--atlas-text-positive)}
.k-underlined{text-decoration:underline}
.k-start{align-items:flex-start}
.k-apart{justify-content:space-between}
.k-middle{justify-content:center}
.k-whole{height:100%}
.k-half{flex:1;min-width:0}
.k-flat{border:0}
.k-side{padding:0 16px}
.k-side:not(:has(*)),.k-side:has(>.k-contents:empty:only-child){display:none}
.k-section-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:24px;width:100%}
.k-addresses{padding-top:16px}
.k-default-address{margin-bottom:8px}
.k-slider{padding-top:16px}
.k-card-line{margin-bottom:12px}
.k-order .k-card-line{margin-bottom:4px}
.kl-hub-share-favorites-button>span:last-child{color:var(--atlas-text-primary);font-weight:400}
.kl-hub-share-favorites-button svg{width:20px;height:20px}
.k-after{margin-bottom:16px}
.k-after-wide{margin-bottom:24px}
.k-page-pad{padding:0 16px 24px}
.k-pad-page{position:relative;min-height:100%;padding:24px 16px}
.k-cover-all{position:absolute;inset:0;display:flex;align-items:center;justify-content:center}
.k-picture{width:64px;height:64px;flex:none;border:1px solid var(--atlas-border-light)}
.k-mosaic{display:grid;flex:none;grid-template:1fr 1fr/1fr 1fr;gap:2px;width:64px;height:64px;overflow:hidden;border-radius:var(--atlas-thumbnail-border-radius)}
.k-tile{display:flex;align-items:center;justify-content:center;width:100%;height:100%;min-height:0;border-radius:0;background:var(--atlas-overlay-light);object-fit:cover}
.k-end{height:1px}
.k-status{margin-bottom:auto;padding:2px 8px;border:1px solid var(--atlas-text-primary);border-radius:12px;white-space:nowrap}
.k-plan-head{margin-bottom:8px}
.k-one-order{padding:0 16px}
.k-plain-item.k-plain-item{display:flex;align-items:center;gap:12px;border:0}
.k-lines-list{display:flex;flex-direction:column;gap:16px}
.k-line{display:flex;align-items:center;gap:12px;width:100%}
.k-price-row{display:flex;justify-content:space-between}
.k-price-row:not(:last-child){margin-bottom:8px}
.k-steps-row{padding:0 24px}
.k-edit{padding:3px 8px;border:1px solid var(--atlas-button-primary);border-radius:var(--atlas-button-border-radius-normal);color:var(--atlas-button-primary);font:500 14px/24px var(--atlas-font-family);text-decoration:none}
.kl-hub-order-summary__top,.kl-hub-subscription-summary__top{margin-bottom:24px}
.kl-hub-order-summary__top>.kl-hub-h2,.kl-hub-subscription-summary__top>.kl-hub-h2{margin-bottom:8px}
.kl-hub-orders{display:flex;flex-direction:column;gap:24px;padding-bottom:24px}
.kl-hub-orders__login-block,.kl-hub-orders__recent,.kl-hub-subscriptions{padding:0 16px}
.kl-hub-orders__past>.kl-hub-heading{padding:16px}
`;
/** Coupons, rewards and the cart. */
const offers = `
.k-copy{padding:12px 16px}
.k-ticket{padding:16px;text-align:center}
.k-ticket-head{display:flex;flex-direction:column;align-items:center;margin-bottom:16px}
.k-ticket-part{margin-bottom:16px}
.k-ticket-note{margin-top:16px}
.k-icon-image{width:24px;height:24px}
.k-reward{width:28px;height:28px;object-fit:contain;background:none;border-radius:0}
.k-reward-large{width:40px;height:40px;object-fit:contain;background:none;border-radius:0}
.k-coupons{padding:0 16px}
.k-coupons>.kl-hub-heading{padding:16px 0}
.k-coupons .k-plain-item{padding:16px 0}
.k-flat.k-coupons{padding:0}
.k-meter-row{margin-top:8px}
.k-next{margin-top:12px}
.k-next>.k-meter{margin-top:4px}
.k-rewards{padding:0 16px 24px}
.k-first{padding-bottom:24px}
.k-cart{display:flex;flex-direction:column;min-height:100%}
.k-cart-line{align-items:stretch}
.k-cart-lines-page{margin:0 -16px;padding:0 16px 16px;border-bottom:1px solid var(--atlas-border-light)}
.k-cart-image{width:110px;height:150px;border:1px solid var(--atlas-border-light)}
.k-chips{margin-top:4px}
.k-stepper{display:inline-flex;align-self:flex-start;align-items:stretch;border:1px solid var(--atlas-border-dark);border-radius:var(--atlas-input-border-radius-normal);background:var(--atlas-background-content)}
.k-stepper:focus-within{border-color:var(--atlas-border-focus)}
.k-stepper>.kl-hub-button-icon{width:44px;height:36px}
input.k-count{width:40px;min-width:0;padding:0 8px;border:solid var(--atlas-border-dark);border-width:0 1px;background:none;color:var(--atlas-text-primary);font:400 16px/24px var(--atlas-font-family);font-variant-numeric:tabular-nums;text-align:center;appearance:none}
input.k-count:focus{outline:none}
.k-cart-bar .k-half>:first-child .k-sale,.k-cart-bar .k-total{font-weight:700}
.k-cart-bar{position:sticky;bottom:0;z-index:1;margin-top:auto;padding:12px 16px 16px;background:color-mix(in srgb,var(--atlas-background-content) 90%,transparent);backdrop-filter:blur(4px)}
`;
export const pageStyles = forms + goods + lists + offers;
