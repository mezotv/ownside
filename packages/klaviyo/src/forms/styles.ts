/** The style sheet of forms and teasers. Colors and sizes arrive as custom properties. */
export const styles = `
:host{font:inherit}
.klaviyo-sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.shell{padding:0;border:0;background:none;color:#000;max-width:none;max-height:none;overflow:visible}
.shell :focus-visible,.teaser:focus-visible,.cross:focus-visible{outline:2px auto var(--kl-focus,#1c65ad);outline-offset:0}
dialog.shell[open]{position:fixed;z-index:var(--ownside-layer);inset:0;display:flex;width:100%;height:100%;overflow:auto;overscroll-behavior:contain}
form:focus-visible{outline:none!important}
dialog.shell::backdrop{background:none}
[data-form=POPUP]{background:var(--kl-overlay)!important}
[data-form=POPUP]>.frame{margin:auto!important;max-width:min(1000px,calc(100% - 20px));min-width:min(200px,100%)}
[data-form=FULLSCREEN]>.frame{width:100%;min-height:100%;display:flex;flex-direction:column}
[data-form=FULLSCREEN] :is(.content,form){flex:1;display:flex}
[data-form=FLYOUT]{position:fixed;z-index:var(--ownside-layer);display:flex;max-width:100%;max-height:100%}
[data-form=FLYOUT]>.frame{max-width:100vw;max-height:100dvh;overflow:auto}
[data-form=FLYOUT][data-direction^=TOP]{top:0}
[data-form=FLYOUT][data-direction^=BOTTOM]{bottom:0}
[data-form=FLYOUT][data-direction^=CENTER]{top:50%;translate:0 -50%}
[data-form=FLYOUT][data-direction$=LEFT]{left:0}
[data-form=FLYOUT][data-direction$=RIGHT]{right:0}
[data-form=FLYOUT]:is([data-direction=TOP_CENTER],[data-direction=BOTTOM_CENTER]){left:50%;translate:-50% 0}
[data-form=BANNER]{position:absolute;z-index:var(--ownside-layer);inset:auto 0 0}
[data-form=BANNER][data-fixed]{position:fixed}
[data-form=BANNER][data-top]{inset:0 0 auto}
.frame{position:relative;width:100%}
form{position:relative;display:flex;margin:0}
.columns{display:flex;flex:1;min-width:0}
.column{display:flex;flex:1 1 0;flex-direction:column;justify-content:center;min-width:0}
[data-form=FULLSCREEN] .column{margin:0 auto;max-width:var(--kl-width)}
.line{display:flex;align-items:stretch}
.block{display:flex;flex:1 0 0;justify-content:flex-start;min-width:0}
.side{flex:0 0 auto;display:flex;overflow:hidden}
.cross{position:absolute;z-index:1;display:grid;place-items:center;padding:0;border:0;border-radius:50%}
.cross::after{content:"";position:absolute;inset:-6px}
.cross svg{width:72%;height:72%}
.plain{display:block;text-align:inherit;width:100%;padding:0;border:0;background:none}
.klaviyo-form-button,.klaviyo-form-custom-button,.block>button{align-self:flex-end;border:0 none;background:var(--kl-button);line-height:1;text-align:center;cursor:pointer;overflow-wrap:anywhere}
.block>button:hover{background:var(--kl-button-hover);color:var(--kl-button-hover-text)!important}
.block>button[aria-busy=true]{opacity:.6}
.rich{width:100%;overflow-wrap:anywhere}
.rich :is(ol,ul){margin:0;padding:0 0 0 48px}
.rich :is(p,h1,h2,h3,h4,h5,h6){margin:0 0 var(--kl-paragraph,0)}
.rich a:hover{text-decoration:none!important}
.rich img{max-width:100%}
img{display:inline-block;height:auto;vertical-align:top}
.entry{position:relative;display:flex;flex:1;flex-direction:column;align-self:flex-end;min-width:0}
.entry :is(label:not(.choice),legend){margin:0;padding:0 0 6px;font-weight:var(--kl-label-weight)}
.entry :is(input:not([type=radio],[type=checkbox]),select){width:100%;height:var(--kl-height);padding:0 0 0 16px;border:1px solid var(--kl-line);border-radius:var(--kl-radius);background-color:var(--kl-back);color:inherit;font:inherit;letter-spacing:inherit}
.entry :is(input,select):hover{border-color:var(--kl-active)!important}
.entry input::placeholder{color:var(--kl-placeholder);opacity:1}
.entry [aria-invalid=true]{border-color:var(--kl-error)!important;outline-color:var(--kl-error)!important}
.entry fieldset{display:flex;flex-direction:column;gap:6px;min-width:0;margin:0;padding:0;border:0}
.entry fieldset.row{flex-flow:row wrap;gap:6px 14px}
.entry fieldset.row legend{width:100%}
.choice{display:flex;align-items:center;gap:8px;cursor:pointer}
.choice input{flex:none;width:20px;height:20px;margin:0;accent-color:var(--kl-active)}
.entry fieldset.consents{gap:0}
.consents .choice{padding-bottom:8px}
.consents p{margin:0}
.phone{display:flex;gap:6px}
.entry .phone select{flex:0 0 84px;width:84px;padding-left:8px}
.entry>[role=alert]{position:absolute;z-index:1;top:calc(100% + 9px);right:0;padding:8px;border:1px solid var(--kl-error);border-radius:4px;background:#fff4f0;box-shadow:1px 1px 4px rgb(0 0 0/.26);color:var(--kl-error);font:14px/1.2 Arial,"Helvetica Neue",Helvetica,sans-serif;pointer-events:none}
.entry>[role=alert]::before{content:"";position:absolute;top:-6px;left:12px;width:10px;height:10px;border:solid var(--kl-error);border-width:1px 0 0 1px;background:inherit;rotate:45deg}
.failure{display:flex;align-items:center;justify-content:center;width:450px;max-width:100%;height:165px;background:#fff}
.failure>div{width:300px;max-width:100%;text-align:center}
[data-form=EMBED] .failure{width:100%}
[data-form=FULLSCREEN] .failure{flex:1;width:100%;height:auto;min-height:100%}
.klaviyo-coupon-box{width:100%}
.coupon{display:flex;align-items:center;width:100%;line-height:1;cursor:copy;overflow-wrap:anywhere;user-select:text}
.coupon>span:first-child{flex:1}
.copy{position:relative;flex:none;width:32px;height:32px;margin-left:16px}
.copy::before,.copy::after{content:"";position:absolute;width:20px;height:22px;border:2px solid;border-radius:4px}
.copy::before{top:0;left:0;clip-path:polygon(0 0,100% 0,100% 8px,8px 8px,8px 100%,0 100%)}
.copy::after{right:0;bottom:0}
.timer{display:flex;justify-content:center;width:100%;font-variant-numeric:tabular-nums;line-height:1.15}
.timer .cell{position:relative;display:flex;flex-direction:column;align-items:center;}
.timer .cell:not([hidden])~.cell::before{content:":";position:absolute;left:0;translate:-50% 0}
.timer .digits{padding:0 .165em;border-radius:6px;background:var(--kl-card)}
.timer .unit{font-size:var(--kl-label-size);font-weight:var(--kl-label-weight)}
.review{width:100%}
.rating{display:flex;margin-bottom:12px;line-height:1.2}
.author{display:inline-flex;align-items:center;gap:4px}
.scratch{position:relative;display:flex;align-items:center;justify-content:center;overflow:hidden}
.scratch:focus{outline:none}
.cover{position:absolute;inset:0;width:100%;height:100%;border-radius:inherit;transition:opacity .32s ease-out}
.cover.gone{opacity:0}
.scratcher{position:absolute;inset:0;width:100%;height:100%;padding:0;border:0;border-radius:inherit;background:none!important;cursor:pointer;touch-action:none}
.scratcher.open{touch-action:auto}
.scratcher:focus-visible{outline:2px solid Highlight!important;outline-offset:-3px!important}
.spin{position:relative;display:grid;place-items:center;width:min(var(--kl-wheel),100%);margin:0 auto;container-type:inline-size}
.wheel{position:relative;width:100%;aspect-ratio:1;overflow:hidden;box-sizing:border-box;border:0 solid;border-radius:50%}
.slice{position:absolute;top:50%;left:50%;width:50%;padding:0 4% 0 14%;overflow:hidden;line-height:1.2;text-align:center;text-overflow:ellipsis;white-space:nowrap;transform-origin:0 50%}
.spin::after{content:"";position:absolute;inset:0;border-radius:50%;box-shadow:inset 0 0 0 1.4cqi var(--kl-pin);pointer-events:none}
.hub{position:absolute;width:20%;aspect-ratio:1;border-radius:50%;background:var(--kl-hub);box-shadow:0 4px 8px rgb(0 0 0/.2),0 6px 20px rgb(0 0 0/.2)}
.pin{position:absolute;right:1px;width:20%;aspect-ratio:1;background:var(--kl-pin);border-radius:20%;clip-path:polygon(100% 0,50% 50%,100% 100%)}
.branding{display:block;padding:6px;color:#303b43;font:12px/1.3 Arial,sans-serif;text-align:center;background:#fff}
.teaser{position:fixed;z-index:var(--ownside-layer);cursor:pointer}
.teaser .face{display:flex;flex-direction:column;justify-content:center;overflow:hidden;padding:8px}
.teaser[data-shape=CIRCLE] .face{border-radius:50%!important}
.teaser[data-direction^=TOP]{top:0}
.teaser[data-direction^=BOTTOM]{bottom:0}
.teaser[data-direction$=LEFT]{left:0}
.teaser[data-direction$=RIGHT]{right:0}
.teaser:is([data-direction=TOP_CENTER],[data-direction=BOTTOM_CENTER]){left:50%;translate:-50% 0}
.teaser[data-direction^=CENTER]{top:50%;translate:0 -50%}
.teaser[data-shape=RECTANGLE][data-direction=CENTER_LEFT]{translate:none;transform:rotate(-90deg) translate(-50%,0);transform-origin:top left}
.teaser[data-shape=RECTANGLE][data-direction=CENTER_RIGHT]{translate:none;transform:rotate(90deg) translate(50%,0);transform-origin:top right}
.teaser[data-shape=CORNER]{clip-path:polygon(0 0,100% 0,0 100%)}
.teaser[data-shape=CORNER][data-direction=TOP_RIGHT]{clip-path:polygon(0 0,100% 0,100% 100%)}
.teaser[data-shape=CORNER][data-direction=BOTTOM_LEFT]{clip-path:polygon(0 0,100% 100%,0 100%)}
.teaser[data-shape=CORNER][data-direction=BOTTOM_RIGHT]{clip-path:polygon(100% 0,100% 100%,0 100%)}
.teaser[data-shape=CORNER] .face>div{max-width:70%;rotate:-45deg}
.teaser[data-shape=CORNER]:is([data-direction=TOP_RIGHT],[data-direction=BOTTOM_LEFT]) .face>div{rotate:45deg}
.teaser>.cross{top:-16px;right:-16px}
.teaser[data-direction$=RIGHT]>.cross{right:auto;left:-16px}
.teaser[data-direction^=TOP]>.cross{top:auto;bottom:-16px}
.teaser[data-shape=CORNER]>.cross{top:4px;right:auto;bottom:auto;left:4px}
.teaser[data-shape=CORNER][data-direction$=RIGHT]>.cross{right:4px;left:auto}
.teaser[data-shape=CORNER][data-direction^=BOTTOM]>.cross{top:auto;bottom:4px}
@media (max-width:600px){.side{display:none}}
@media (forced-colors:active){.cover{display:none}.scratcher{border:2px solid ButtonBorder}}
@media (prefers-reduced-motion:no-preference){
[data-form=POPUP],[data-form=FULLSCREEN]{animation:kl-in .35s ease .25s backwards}
[data-form=FLYOUT],[data-form=BANNER],.teaser{animation:kl-rise 1s ease backwards}
.leaving{animation:kl-out .35s ease forwards}
[data-form=FLYOUT].leaving{animation-duration:.5s}
.timer.flash .digits{animation:kl-flash 1s infinite}
.timer:is(.heartbeat,.pulse) .digits{animation:kl-pulse 1s ease infinite}
}
@keyframes kl-in{from{opacity:0}}
@keyframes kl-rise{from{opacity:0;margin-block:-24px}}
@keyframes kl-out{to{opacity:0}}
@keyframes kl-flash{50%{opacity:.35}}
@keyframes kl-pulse{50%{scale:1.06}}
`;
