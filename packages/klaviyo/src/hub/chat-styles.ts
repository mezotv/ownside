/** The styles of the chat and of what the launcher shows about it. */
export const chatStyles = `
:root{--atlas-chat-bubble-text-primary:#322e2f;--atlas-chat-bubble-background:#f2f2f2;--atlas-message-border-radius:12px;--atlas-caution-base:#fdd926}
.k-chat{display:flex;flex-direction:column;height:100%;border-top:1px solid var(--atlas-overlay-medium)}
.k-chat-product{padding:24px 16px 16px}
.k-log-box{position:relative;flex:1;min-height:0}
.k-log-scroll{height:100%;overflow-y:auto;scrollbar-width:none}
.k-log{display:flex;flex-direction:column;gap:16px;padding:16px 16px 24px}
.k-log-box>[hidden],.k-composer-bar [hidden]{display:none!important}
.k-chat-note .kl-hub-link{color:inherit}
.kl-hub-speaker-divider{padding:8px 0}
.k-message{display:block;align-self:flex-start;margin-right:48px;padding:8px 12px;border:1px solid var(--atlas-overlay-medium);border-radius:var(--atlas-message-border-radius);background:var(--atlas-chat-bubble-background);color:var(--atlas-chat-bubble-text-primary);font-family:var(--atlas-font-family);font-size:14px;line-height:20px;text-align:start;overflow-wrap:break-word;white-space:pre-wrap;word-break:break-word}
.k-message.k-own{align-self:flex-end;margin:0 0 0 48px;border:0;background:var(--atlas-button-primary);color:var(--atlas-text-primary-inverse)}
.k-message.k-plain{border:0;padding-inline:0;background:none;color:var(--atlas-text-primary)}
.k-message *{margin-block:0}
.k-message :is(h1,h2,h3,h4,h5,h6){padding-block-end:8px;color:inherit;font-family:var(--atlas-heading-font-family);font-size:14px;font-weight:var(--atlas-font-weight-heading);line-height:20px}
.k-message :is(p+p,p+ul,p+ol,ul+p,ol+p){margin-block-start:20px}
.k-message :is(ul,ol){margin-inline:0;padding-inline-start:24px;list-style-position:outside;white-space:normal}
.k-message ul>li{list-style-type:disc}
.k-message ol>li{list-style-type:decimal}
.k-message img{display:block;max-width:100%;height:auto;border-radius:var(--atlas-message-border-radius);cursor:pointer}
.k-message a{color:var(--atlas-button-primary);font-weight:600;text-decoration:underline}
.k-message.k-own a{color:inherit}
.k-files{display:flex;flex-direction:column;align-items:flex-start;gap:8px}
.k-files.k-own{align-self:flex-end;align-items:flex-end}
.k-shot{max-width:300px;max-height:400px;border-radius:var(--atlas-card-border-radius-small);cursor:pointer}
.k-document{display:inline-flex;max-width:240px;color:var(--atlas-text-primary);text-decoration:none}
.k-document>*,span.k-document,.k-preview-box>.k-document{padding:8px 12px 8px 8px;border:1px solid var(--atlas-overlay-medium);border-radius:var(--atlas-card-border-radius-small);max-width:240px}
.k-extension.k-extension{display:flex;flex:none;align-items:center;justify-content:center;min-width:36px;height:36px;padding:0 4px;border-radius:8px;background:var(--atlas-overlay-light);font-weight:700}
.k-typing{display:flex;gap:5px;padding:16px}
.k-typing>span{width:6px;height:6px;border-radius:50%;background:var(--atlas-chat-bubble-text-primary);animation:k-dot 1.5s infinite ease-in-out}
.k-typing>:nth-child(2){animation-delay:.2s}
.k-typing>:nth-child(3){animation-delay:.4s}
.k-shimmer{padding:4px;background:linear-gradient(90deg,currentColor 0 30%,color-mix(in srgb,currentColor 30%,transparent) 50%,currentColor 70% 100%) 0/300% 100%;background-clip:text;-webkit-text-fill-color:transparent;animation:k-shimmer 3s linear infinite}
.k-answers{display:flex;flex-direction:column;align-items:flex-start;gap:6px}
.k-choice.kl-hub-button{text-align:left;text-transform:none}
.k-notice{padding:16px}
.k-chat-login{text-align:center}
.k-chat-login>.kl-hub-heading{margin-bottom:12px}
.k-chat-login .kl-hub-input{text-align:center}
.k-known-email{width:calc(100% - 48px);align-self:flex-end}
.k-email-card{width:100%;padding:16px;border:1px solid var(--atlas-border-light);border-radius:var(--atlas-message-border-radius);background:var(--atlas-background-content)}
.k-email-title{margin-bottom:4px;color:var(--atlas-heading-text-primary);font-family:var(--atlas-heading-font-family);font-weight:700}
.k-email-card label{display:block;margin-bottom:16px;color:var(--atlas-button-primary);line-height:16px}
.k-email-card .kl-hub-input{border-color:var(--atlas-border-light)}
.k-email-send.kl-hub-button{flex:none;width:50px;height:40px;padding:0}
.k-help-card .k-notice{display:flex;flex-direction:column;gap:12px;padding:12px 16px 16px}
.k-heavy{font-weight:700}
.k-chat-picture{flex:none;width:64px;height:64px;border:1px solid var(--atlas-overlay-light)}
.k-log .kl-hub-card:has(>.k-ticket){width:fit-content}
.k-help-picture{max-width:75px;max-height:75px;padding:8px;border:1px solid rgba(0,0,0,.15);background:none}
.k-chat-end{gap:6px;padding:24px 0;color:var(--atlas-overlay-heavy);font-family:var(--atlas-font-family);font-size:12px;line-height:normal}
.k-chat-end>span{flex:1;height:1px;background:var(--atlas-overlay-medium)}
.k-chat-end>p{margin:0;font-size:inherit;max-width:75%}
.k-survey{margin:16px 0}
.k-survey-head{padding:12px;text-align:center}
.k-survey-body{padding:0 12px 12px}
.k-thanks{padding:24px 12px;font-size:18px;font-weight:700;line-height:24px}
.k-marks{display:flex;justify-content:space-between;gap:8px;padding:12px 0}
.k-composer-actions>.kl-hub-button-icon{--k-color:var(--atlas-overlay-heavy)}
.k-composer-actions>.kl-hub-button-icon[disabled]{opacity:.4}
.k-mark.kl-hub-button{flex:1;min-width:0;height:84px;padding:16px 4px;border-color:var(--atlas-border-light)}
.k-mark.k-chosen{border-color:var(--atlas-button-primary)}
.k-face{font-size:32px;line-height:1}
.k-stars .k-mark{color:grey}
.k-stars .k-mark.k-lit,.k-stars:hover .k-mark:not(.k-mark:hover~.k-mark){color:var(--atlas-caution-base)}
.k-survey-text{height:auto;margin-bottom:16px;resize:vertical}
.k-fresh.kl-hub-button{position:absolute;left:50%;bottom:16px;z-index:1;border-radius:999px;background:var(--atlas-background-content);box-shadow:0 2px 8px var(--atlas-overlay-medium);transform:translateX(-50%)}
.k-composer-bar{padding:16px;padding-bottom:calc(16px + env(safe-area-inset-bottom,0px) + var(--kl-local-keyboard-lift,0px));border-top:1px solid var(--atlas-overlay-light);background:var(--atlas-background-content);transition:padding-bottom 225ms ease-out}
.k-composer{display:flex;align-items:flex-end;gap:8px;padding:6px 8px 6px 12px;border:1px solid var(--atlas-overlay-heavy);border-radius:var(--atlas-button-border-radius-normal);background:var(--atlas-background-content);box-shadow:0 4px 4.5px 0 rgba(0,0,0,.02),0 16px 8px 0 rgba(0,0,0,.02),0 36px 10.5px 0 rgba(0,0,0,.01)}
.k-composer:focus-within{border-color:var(--atlas-border-focus)}
.k-composer.k-expanded{flex-direction:column;align-items:stretch;gap:0}
.k-composer[data-disabled=true]{background-color:var(--atlas-overlay-light)}
.k-composer textarea{flex:1;min-width:0;height:24px;min-height:0;margin:4px 0;padding:0 4px;overflow:hidden auto;border:0;outline:0;resize:none;box-shadow:none;background:none;color:var(--atlas-text-primary);font:var(--atlas-font-weight-normal) 16px/24px var(--atlas-font-family);appearance:none}
.k-composer textarea::placeholder{color:var(--atlas-text-placeholder)}
.k-expanded textarea{flex:none}
.k-composer-actions{flex:none;justify-content:flex-end}
.k-composer-actions>[disabled]{border-color:transparent;background:none}
.k-submit.kl-hub-button{width:32px;height:32px;padding:0;border-radius:var(--atlas-button-border-radius-small)}
.k-submit[aria-disabled=true]{border-color:var(--atlas-overlay-light);background:var(--atlas-overlay-light);color:var(--atlas-overlay-heavy);cursor:not-allowed}
.k-tick{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:inherit}
.k-tick:disabled{pointer-events:none}
.k-preview-box{position:relative;display:inline-block;max-width:240px}
.k-preview{display:block;width:64px;height:64px;border:1px solid var(--atlas-overlay-light);border-radius:var(--atlas-card-border-radius-small);object-fit:cover}
.k-preview-wait{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;border-radius:var(--atlas-card-border-radius-small);background:rgba(0,0,0,.4);color:#fff}
.k-preview-remove.kl-hub-button{position:absolute;top:-6px;right:-6px;border-radius:50%;background:var(--atlas-background-content);box-shadow:0 0 0 1px var(--atlas-overlay-medium)}
.k-menu{display:flex;flex-direction:column}
.k-pop.k-menu{padding:0}
.k-menu-item{padding:8px 16px;font-size:16px;line-height:24px}
.k-menu-item:is(:hover,:focus-visible){outline:none;background:var(--atlas-overlay-light)}
.k-menu-item:disabled{opacity:.5;cursor:default}
.k-points-card{width:fit-content}
.k-loyalty-link{display:block;align-self:flex-start;color:inherit;text-decoration:none}
.k-mini{display:inline-flex;align-items:center;justify-content:center;flex:none;min-width:40px;width:40px;height:40px;border-radius:var(--atlas-thumbnail-border-radius);object-fit:cover}
.k-stacked>*+*{margin-left:-8px}
.k-more-count{background:var(--atlas-border-light);color:var(--atlas-text-secondary);font-family:var(--atlas-font-family);font-size:12px}
.k-cart-lines{display:flex;flex-direction:column;gap:12px;margin:16px 0 0;padding:0;list-style:none}
.k-log .k-carousel{align-items:stretch;padding-bottom:1px}
@keyframes k-dot{0%,80%,100%{transform:scale(0)}40%{transform:scale(1)}}
`;
