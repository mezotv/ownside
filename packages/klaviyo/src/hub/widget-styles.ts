/** The pages with questions and with help, and the parts that stand in the page itself. */
export const widgetStyles = `
.k-faq{display:flex;flex-direction:column;min-height:100%}
.k-faq-top{padding:0 16px 24px}
.k-faq-part{margin-top:24px}
.k-faq-part .k-goods-card{width:auto}
.k-faq-list{flex:1;padding:16px 0;border-top:1px solid var(--atlas-overlay-light)}
.k-faq-list>.k-pad16{padding:16px}
.k-faq-list .kl-hub-list-item.kl-hub-list-item.kl-hub-list-item{border:0}
.k-news-disc{position:relative;flex:none;width:40px;height:40px}
.k-news-dot{position:absolute;top:0;right:0;width:10px;height:10px;border-radius:50%;background:var(--atlas-button-primary)}
.k-news-card .kl-hub-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.kl-hub-accordion__heading{margin:0;font:inherit}
.kl-hub-accordion__icon{transition:transform .15s ease-in-out}
.kl-hub-accordion__icon--expanded{transform:rotate(180deg)}
.kl-hub-accordion{transition:background .15s ease-in-out}
.kl-hub-accordion--expanded{background:var(--atlas-overlay-light)}
.kl-hub-accordion__panel{display:grid;grid-template-rows:0fr;transition:grid-template-rows .15s ease-in-out}
.kl-hub-accordion--expanded>.kl-hub-accordion__panel{grid-template-rows:1fr}
.kl-hub-accordion__content{overflow:hidden}
.k-answer{padding:0 16px 16px}
.k-answer>.kl-hub-link{display:block;margin-top:8px;font-size:var(--atlas-font-size-normal);line-height:18px}
.k-help{display:flex;flex-direction:column;gap:24px;margin:16px 0;padding:0 16px 16px}
.k-help-items{padding-bottom:32px}
.k-help-choices{display:flex;flex-direction:column;gap:12px}
.k-help-list{display:flex;flex-direction:column;gap:8px;margin:24px 0 0;padding:0;list-style:none}
.k-help-line{display:flex;align-items:center;gap:16px;padding:12px 16px;border-bottom:1px solid var(--atlas-overlay-light);cursor:pointer}
.k-help-form .k-help-list>li{padding:12px 16px;border:1px solid var(--atlas-overlay-light);border-radius:var(--atlas-thumbnail-border-radius)}
.k-help-check{flex:none;width:20px;height:20px;margin:3px 3px 3px 4px;accent-color:var(--atlas-button-primary)}
.k-help-note{box-sizing:border-box;width:100%;height:120px;padding:6px 12px;border:1px solid var(--atlas-border-dark);border-radius:var(--atlas-input-border-radius-small);background:none;color:var(--atlas-text-primary);font:400 16px/24px var(--atlas-font-family)}
.k-faq-widget{display:flex;flex-flow:row wrap;gap:8px}
.k-faq-button.k-faq-button.k-faq-button{display:flex;gap:8px;padding:12px;border:0;background:var(--atlas-faq-fill-color);color:var(--atlas-faq-font-color);font-family:var(--atlas-faq-font-family);font-weight:var(--atlas-faq-font-weight);text-align:start}
.k-favorite-row{display:flex;width:100%}
.k-favorite.k-favorite.k-favorite,.k-favorite-icon.k-favorite-icon.k-favorite-icon{align-items:center;justify-content:center;gap:12px;padding:0;font-family:var(--atlas-favorites-font-family);font-weight:var(--atlas-favorites-font-weight)}
.k-favorite.k-favorite.k-favorite{display:flex;height:40px;padding:0 12px;border:1px solid var(--atlas-favorites-fill-color);background:var(--atlas-favorites-fill-color);color:var(--atlas-favorites-font-color)}
.k-favorite-icon.k-favorite-icon.k-favorite-icon{position:absolute;top:8px;right:12px;z-index:100;display:block;width:auto;padding:6px 0;border:0;background:none;color:var(--atlas-favorites-icon-color)}
.k-embedded .k-slider{padding-top:0}
.k-embedded .k-bleed{margin:0;padding:0;scroll-padding:0}
.k-embedded .k-narrow{max-width:400px}
`;
