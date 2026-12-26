/** Adaptive Search: its window, its search on the page For You and its suggestions. */
export const guideStyles = `
.k-guide-veil{display:flex;align-items:center;justify-content:center}
.kl-hub-concierge{display:flex;flex-direction:column;width:min(1300px,calc(100vw - 48px));min-width:300px;height:calc(100vh - 48px);padding-bottom:64px;overflow:auto;border-radius:24px;background:var(--atlas-background-content);color:var(--atlas-text-primary);font-family:var(--atlas-font-family);outline:none;opacity:0;transform:scale(.8);transition:opacity 250ms,transform 250ms}
.kl-hub-modal-veil--opened>.kl-hub-concierge{opacity:1;transform:none}
.k-guide-head{position:sticky;top:0;z-index:2;display:flex;flex:none;align-items:center;justify-content:flex-end;height:64px;padding:12px;background:var(--atlas-background-content)}
.k-guide-content{padding:0 24px}
.k-guide-results{display:flex;flex-direction:column;gap:32px;padding-bottom:24px}
.k-guide-results.k-guide-failure{gap:24px;padding:0}
.k-guide-failure>.kl-hub-text{padding:40px 0;text-align:center}
.k-guide-top{display:flex;flex-direction:column;gap:12px;max-width:660px}
.k-guide-eyebrow.kl-hub-text{font-weight:700;letter-spacing:.12em;text-transform:uppercase}
.k-guide-lines{display:flex;flex-direction:column;gap:8px}
.k-guide-form{display:flex;gap:8px}
.k-guide-form>.kl-hub-input{flex:1;min-width:0}
.k-guide-form>.kl-hub-button{flex:none}
.k-guide-filters{display:flex;flex-direction:column;gap:12px;padding:12px 0;border-top:1px solid var(--atlas-overlay-medium);border-bottom:1px solid var(--atlas-overlay-medium)}
.k-guide-caption.kl-hub-text{font-weight:700;letter-spacing:.06em;text-transform:uppercase}
.k-guide-chips{display:contents;list-style:none}
.k-guide-list{display:flex;flex-wrap:wrap;gap:8px;margin:0;padding:0;list-style:none}
.k-guide-list>li{margin:0}
.k-guide-chip{display:inline-flex;align-items:center;gap:4px;padding:8px 12px;border-radius:var(--atlas-chip-border-radius);background:var(--atlas-overlay-light)}
.k-guide-chip .kl-hub-icon,.k-guide-chip svg{width:12px;height:12px}
.k-guide-toggle .kl-hub-icon{transition:transform 150ms}
.k-guide-toggle[aria-expanded=true] .kl-hub-icon{transform:rotate(45deg)}
.k-guide-panel{display:flex;flex-direction:column;gap:12px;max-width:660px;padding:16px;border:1px solid var(--atlas-overlay-medium);border-radius:var(--atlas-card-border-radius-small)}
.k-guide-groups{display:flex;flex-direction:column;gap:40px}
.k-guide-group{display:flex;flex-direction:column;gap:16px;min-width:0}
.k-guide-spinner{padding:24px 0}
.k-guide-spinner>.k-loading{padding:0;justify-content:flex-start}
.k-guide-track{display:grid;grid-auto-columns:190px;grid-auto-flow:column;grid-template-rows:auto auto;gap:8px 24px;overflow:auto hidden;scroll-snap-type:x proximity;scrollbar-width:none}
.k-guide-offer{display:grid;width:calc(100% - 6px);grid-row:span 2;grid-template-rows:subgrid;min-width:0;scroll-snap-align:start}
.k-guide-card{display:flex;flex-direction:column;gap:8px;min-width:0}
.k-guide-image{margin-bottom:4px}
.k-guide-image .k-guide-heart.kl-hub-button{position:relative;top:4px;right:4px}
.k-guide-picture.kl-hub-img{width:100%;height:auto;aspect-ratio:165/210}
.k-guide-details{display:flex;flex:1;flex-direction:column}
.k-guide-choice{margin:12px 0 8px}
.k-guide-choice .kl-hub-select{height:32px;padding:5px 12px;font-size:14px;line-height:20px}
.k-guide-buy{display:flex;flex-direction:column;gap:4px}
.k-guide-search{display:flex;flex-direction:column;gap:12px}
.k-guide-plan{display:flex;flex-direction:column;gap:12px;margin-top:4px}
.k-guide-plan-head.kl-hub-text{font-weight:700;letter-spacing:.1em;text-transform:uppercase}
.k-guide-pill.kl-hub-unstyled-button{padding:8px 16px;border-radius:999px;background:color-mix(in srgb,var(--atlas-primary-color) 12%,transparent);color:var(--atlas-text-primary);font-size:12px;font-weight:700;line-height:16px}
.k-guide-pill.kl-hub-unstyled-button:hover{background:var(--atlas-primary-color);color:var(--atlas-text-primary-inverse)}
.k-objectives{display:flex;flex-wrap:wrap;gap:8px}
@media (max-width:480px){.kl-hub-concierge{width:100vw;height:100vh;border-radius:0}.k-guide-track{grid-auto-columns:160px}}
@media (prefers-reduced-motion:reduce){.kl-hub-concierge{transition:none}}
`;
