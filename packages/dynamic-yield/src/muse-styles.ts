const font =
  "font-family:var(--dy-font-family),Inter,system-ui,sans-serif!important";
const pressable =
  "cursor:pointer;box-sizing:border-box;display:flex;justify-content:center;align-items:center;transition:border .3s,background-color .3s,box-shadow .2s";
const round = (size: number) =>
  `width:${size}px;height:${size}px;border-radius:50%`;
const centered = "display:flex;justify-content:center;align-items:center";
const cut = "white-space:nowrap;overflow:hidden;text-overflow:ellipsis";
const wrapper = "#dy-muse-chat-wrapper";

/** The panel, the conversation and the quick view, which both layouts share. */
const shared = `
@import url("https://fonts.googleapis.com/css2?family=Inter:wght@400;500;700&display=swap");
.dy-muse-hidden{display:none!important}
#dy-muse-chat-overlay{position:fixed;inset:0;width:100%;height:100%;background:#0006;z-index:99999}
${wrapper}{position:fixed;top:0;right:0;z-index:10000000000000000;width:80%;height:100%;margin:0;background:#fff;color:var(--dy-dark1);${font};letter-spacing:0!important;border-radius:30px 0 0 30px;box-shadow:-4px 1px 8px 7px #0000001a;transform:translateX(100%);transition:transform .3s}
${wrapper} ul{list-style:none;margin:0;padding:0;min-height:160px}
${wrapper} label{text-transform:none!important;letter-spacing:normal!important}
#dy-chat-screen{display:flex;flex-direction:column;width:100%;height:100%}
#dy-chat-screen li{font-weight:400;text-align:left}
.main-loader{display:inline-block;box-sizing:border-box;width:100px;height:100px;border:2px solid var(--dy-main-color);border-bottom-color:transparent;border-radius:50%;animation:dy-muse-turn 1s linear infinite}
.dy-muse-header{display:flex;align-items:center;gap:8px;padding:13px 16px;border-bottom:1px solid #e4e8f0;${font};font-weight:700;line-height:24px}
.dy-muse-header-right{display:flex;align-items:center;gap:8px;margin-left:auto}
.dy-muse-header-restart-btn{${pressable};gap:5px;height:36px;padding:8px 10px;border:1px solid var(--dy-light2);border-radius:25px;background:var(--dy-light);color:var(--dy-dark2);font-size:13px}
.dy-muse-header-restart-btn-text{margin:0!important;font-weight:500;line-height:19px;cursor:pointer}
.dy-muse-header-close,.iframe-close,.iframe-go-back{${pressable};${round(36)};border:1px solid var(--dy-light2)!important;color:var(--dy-dark2)}
.dy-muse-header-restart-btn:hover,.dy-muse-header-close:hover,.iframe-close:hover,.iframe-go-back:hover{background:var(--dy-light2);box-shadow:0 4px 4px #0000001a}
.iframe-close,.iframe-go-back{position:absolute;top:12px;z-index:10000;background:var(--dy-light2)}
.iframe-close{right:16px}
.iframe-go-back{left:16px;display:none}
.dy-muse-rounded-image{${round(36)};background:var(--dy-light);object-fit:contain}
.dy-muse-messages{display:flex;flex-direction:column;flex-grow:1;justify-content:space-between;padding:24px 16px;overflow:hidden auto}
.dy-muse-message-list{display:flex;flex-direction:column;gap:8px}
.dy-muse-message-list::after{content:"";height:8px}
.dy-muse-message-item{position:relative;box-sizing:border-box;max-width:500px;padding:12px 16px;border-radius:20px;color:#212125;font-size:14px;line-height:20px;overflow-wrap:anywhere;animation:dy-muse-rise .3s}
.dy-muse-message-item.left{align-self:start;background:var(--dy-light2)}
.dy-muse-message-item.left.gallery{align-self:stretch;max-width:none}
.dy-muse-message-item.right{align-self:end;background:var(--dy-client-msg-color)}
.dy-muse-message-item.right.flexbox{display:flex}
.dy-muse-message-search-by-image{height:86px}
.dy-muse-message-gallery{position:relative;display:flex;flex-direction:column;gap:10px}
.dy-muse-message-gallery-title{color:var(--dy-dark2);font-weight:500}
.dy-muse-message-gallery-container{display:flex;gap:12px;color:var(--dy-dark2);scrollbar-width:none}
.dy-muse-message-gallery-btn{${pressable};${round(42)};position:absolute;top:41%;z-index:1;border:1px solid var(--dy-light2);background:var(--dy-light);color:var(--dy-dark2)}
.dy-muse-message-gallery-btn.dy-prev{left:1%}
.dy-muse-message-gallery-btn.dy-next{right:1%}
.dy-muse-message-gallery-item{display:flex;flex-direction:column;gap:4px}
.dy-muse-message-gallery-item-image{position:relative;height:202px;margin-bottom:4px;cursor:pointer}
.dy-muse-message-gallery-item-image img{width:158px;height:202px;border-radius:3px;object-fit:cover;box-shadow:0 0 4px #0000000f;user-select:none}
.dy-muse-message-gallery-item-name,.dy-muse-message-gallery-item-secondary-text{${cut};width:158px;font-size:12px!important;line-height:14.5px!important}
.dy-muse-message-gallery-item-prices{display:flex;gap:5px}
.dy-muse-message-gallery-item-original-price{color:var(--dy-dark3)!important;text-decoration:line-through!important}
.dy-muse-show-similiar-container{${pressable};${round(34)};position:absolute;right:7px;bottom:10px;border:1px solid var(--dy-light2);background:#fff;color:var(--dy-dark2);box-shadow:0 0 4px #0000000f}
.dy-muse-show-similiar-container:hover{background:var(--dy-light2)}
.dy-muse-message-input{display:flex;box-sizing:content-box;height:44px;background:#f8f8fa}
.dy-muse-message-input-field{box-sizing:border-box;width:796px;height:100%;min-height:44px;padding:10px 39px 12px 28px;overflow:hidden;border:1px solid var(--dy-light3);border-radius:20px;outline:none;resize:none;${font};font-size:14px;font-weight:400;line-height:20px;transition:box-shadow .3s}
.dy-muse-message-input-field:focus{box-shadow:0 4px 4px #00000026}
.dy-muse-message-input-field::placeholder{color:var(--dy-dark2);text-transform:none!important}
.dy-muse-message-input-field:disabled{background:var(--dy-light)}
.dy-muse-message-input-field:disabled::placeholder{color:var(--dy-light3)}
.dy-muse-message-input .dy-muse-message-input-btn{${pressable};${round(36)};position:absolute;min-width:0!important;padding:5px;border:0;background:var(--dy-main-color)!important;color:#fff}
.dy-muse-message-input .dy-muse-message-input-btn:hover{box-shadow:0 4px 4px #0000001a}
.dy-muse-message-input .dy-muse-message-input-btn:disabled{opacity:.5!important}
.dy-muse-message-input .dy-muse-search-by-image-btn{left:18px;background:transparent!important;color:var(--dy-dark1);box-shadow:none!important}
.dy-muse-search-by-image-img{width:25px;height:25px}
.adjust-search-muse-padding{padding-left:55px!important}
.dy-muse-message-input-counter{color:var(--dy-text-color);${font};font-size:12px;font-weight:500;line-height:15px}
.dy-muse-dot-flashing{display:flex;justify-content:center;box-sizing:border-box;width:72px;padding:18px 16px;border-radius:20px;background:var(--dy-light2)}
.dot-flashing,.dot-flashing::before,.dot-flashing::after{width:8px;height:8px;border-radius:50%;background:var(--dy-dark3);animation:dy-muse-flash 1s .5s infinite alternate}
.dot-flashing{position:relative}
.dot-flashing::before,.dot-flashing::after{content:"";position:absolute;top:0;left:-15px;animation-delay:0s}
.dot-flashing::after{left:15px;animation-delay:1s}
.dy-muse-customer-care-response{white-space:pre-wrap}
.link-list{margin-top:12px}
.link-item{display:flex;align-items:center;margin-bottom:8px}
.link-image{${round(24)};margin-right:8px}
.link-text{color:#1f5cf6;text-decoration:none}
.link-text:hover{text-decoration:underline}
#quick-view-overlay{position:fixed;inset:0;z-index:999999;background:#00000080;${centered}}
#quick-view-container{position:relative;display:flex;justify-content:center;width:100%;max-width:1082px;height:722px;margin:20px;border-radius:30px;background:#fff}
#quick-view-container .main-loader{position:absolute;top:40%}
#quick-view-iframe{min-width:100%;height:100%!important;border:0;border-radius:30px;opacity:0}
@keyframes dy-muse-turn{to{transform:rotate(360deg)}}
@keyframes dy-muse-rise{from{transform:translateY(10px)}}
@keyframes dy-muse-flash{50%,to{background:var(--dy-light3)}}
@media (max-width:768px){
${wrapper}{top:auto;bottom:0;width:100%;max-width:none;border-radius:0;transform:translateY(100%)}
.dy-muse-header{padding:8px 16px;font-size:20px}
.dy-muse-header-restart-btn{width:36px}
.dy-muse-header-restart-btn-text,.dy-next,.dy-prev,.iframe-close{display:none!important}
.iframe-go-back{display:flex}
#quick-view-container{height:100%;margin:0;border-radius:0}
#quick-view-iframe{border-radius:0}
}
@media (max-width:480px){.dy-muse-message-input-field{font-size:16px}}
@media (max-width:420px){
.dy-muse-message-gallery-container{gap:10px}
.dy-muse-message-gallery-item,.dy-muse-message-gallery-item-name,.dy-muse-message-gallery-item-secondary-text{width:142px}
.dy-muse-message-gallery-item-image,.dy-muse-message-gallery-item-image img{height:181px}
.dy-muse-message-gallery-item-image img{width:142px}
}
@media (prefers-reduced-motion:reduce){${wrapper},.dy-muse-message-item{transition:none;animation:none}}
`;

/** Cutting an item out of a picture. */
const cropping = `
#dy-muse-messages-image-cover-wrapper{position:relative;display:none;height:100%;padding:10px}
#dy-muse-messages-image-cover{position:relative;${centered};flex-direction:column;height:100%;border-radius:10px;background:#000}
#dy-close-image-button{position:absolute;top:20px;left:0;z-index:1;${centered};width:100%;color:#fff}
#dy-close-image-button-svg-wrapper{position:absolute;top:20px;right:20px;z-index:1;color:#fff;cursor:pointer}
#crop-button{position:absolute;bottom:25px;border:0;background:none;color:#fff;cursor:pointer}
.dy-muse-crop{position:relative;overflow:hidden;border-radius:4px;background:#000;touch-action:none;user-select:none;cursor:crosshair}
.dy-muse-crop.moves-picture{cursor:move}
.dy-muse-crop>img{position:absolute;top:0;left:0;max-width:none!important;max-height:none!important;opacity:.5}
.dy-muse-crop-box{position:absolute;top:0;left:0;cursor:move}
.dy-muse-crop-view{position:absolute;inset:0;overflow:hidden;border-radius:20px}
.dy-muse-crop-view img{display:block;max-width:none!important;max-height:none!important}
.dy-muse-crop-corner{position:absolute;box-sizing:border-box;width:28px;height:28px;border:0 solid #fff}
.dy-muse-crop-corner[data-corner="nw"]{top:-6px;left:-6px;border-width:6px 0 0 6px;border-top-left-radius:20px;cursor:nwse-resize}
.dy-muse-crop-corner[data-corner="ne"]{top:-6px;right:-6px;border-width:6px 6px 0 0;border-top-right-radius:20px;cursor:nesw-resize}
.dy-muse-crop-corner[data-corner="sw"]{bottom:-6px;left:-6px;border-width:0 0 6px 6px;border-bottom-left-radius:20px;cursor:nesw-resize}
.dy-muse-crop-corner[data-corner="se"]{right:-6px;bottom:-6px;border-width:0 6px 6px 0;border-bottom-right-radius:20px;cursor:nwse-resize}
@media (max-width:768px){
#dy-muse-messages-image-cover-wrapper{position:fixed;z-index:1;width:100vw;height:100vh;padding:0}
#dy-muse-messages-image-cover{border-radius:0}
#crop-button{position:fixed}
}
`;

/** The first screen with suggested questions only. */
const plain = `
${wrapper}{max-width:828px;overflow-y:scroll}
.dy-muse-header{font-size:20px}
#dy-welcome-screen{display:flex;flex-direction:column;box-sizing:border-box;width:100%;height:100%;background:var(--dy-light)}
#dy-welcome-screen .dy-muse-header{border:0}
.dy-welcome-screen-content{display:flex;flex-direction:column;flex-grow:1;align-items:center;position:relative;padding:40px 16px 0}
.dy-welcome-screen-content .dy-muse-rounded-image{${round(80)}}
.dy-welcome-screen-content .dy-muse-header-title{margin-top:16px;font-size:24px;font-weight:700;line-height:30px}
.dy-muse-header-description{max-width:440px;margin:12px 0 24px;color:var(--dy-dark2);font-size:16px;line-height:24px;text-align:center}
.dy-muse-footer .dy-muse-message-input{position:relative;padding:20px 16px 28px;border-top:1px solid #e4e8f0}
.dy-muse-footer .dy-muse-message-input-btn{right:20px;bottom:32px}
.dy-muse-footer .dy-muse-message-input-counter{position:absolute;bottom:8px;left:39px}
.dy-welcome-screen-content .dy-muse-message-input{position:relative;width:min(440px,100%);background:none}
.dy-welcome-screen-content .dy-muse-message-input-btn{right:5px;bottom:4px}
.dy-muse-welcome-suggestions{width:min(440px,100%);margin-top:38px}
.dy-muse-welcome-suggestions-list{display:flex;flex-direction:column;align-items:center;gap:10px}
.dy-muse-welcome-suggestions-item{box-sizing:border-box;padding:8px 16px;border:1px solid var(--dy-light3);border-radius:20px;background:var(--dy-light);color:var(--dy-dark2);font-size:14px;line-height:20px;cursor:pointer}
.dy-muse-welcome-suggestions-item:hover{background:var(--dy-light2)}
.dy-muse-welcome-disclaimer{padding:12px 20px;color:var(--dy-dark2);font-size:12px;line-height:19px;text-align:center}
`;

/** The first screen with products and suggested questions in a grid. */
const grid = `
${wrapper}{max-width:700px;overflow:hidden}
.dy-muse-header{font-size:24px}
.dy-muse-header-close,.iframe-close,.iframe-go-back,.dy-muse-header-restart-btn,.dy-muse-message-gallery-btn,.dy-muse-show-similiar-container{border-color:var(--dy-light3)!important}
.dy-muse-header-close:hover,.iframe-close:hover,.iframe-go-back:hover,.dy-muse-header-restart-btn:hover,.dy-muse-message-gallery-btn:hover,.dy-muse-show-similiar-container:hover{border-color:var(--dy-dark3)!important;background:var(--dy-light);box-shadow:none}
.dy-muse-footer{display:flex;flex-direction:column;padding:20px 16px 28px;border-top:1px solid #e4e8f0;background:#f8f8fa}
.dy-muse-message-wrapper{display:flex;flex-direction:column}
.dy-muse-message-input.new-layout{position:relative;height:48px;background:none}
.dy-muse-message-input-field.new-layout{width:100%!important;padding:5px 50px 5px 19px;border:2px solid var(--dy-dark1)!important;border-radius:27px!important}
.dy-muse-message-input-field.new-layout::placeholder{color:var(--dy-disabled)}
.dy-muse-message-input-btn.new-layout{right:5px;bottom:5px;width:38px!important;height:38px!important}
.dy-muse-search-by-image-btn{bottom:5px}
.dy-muse-message-input-counter{min-height:15px;text-align:right}
#dy-welcome-screen{display:flex;flex-direction:column;width:100%;height:100%;background:var(--dy-light)}
#dy-welcome-screen .dy-muse-header{box-sizing:border-box;height:60px;padding:12px 16px;border:0}
#dy-welcome-screen .dy-muse-message-input{width:440px}
.dy-welcome-screen-content{padding:12px;overflow:auto}
.dy-muse-welcome-input-wrapper{${centered};flex-direction:column}
.dy-muse-welcome-input-wrapper.desktop{position:relative;min-height:150px}
.dy-muse-welcome-input-wrapper.mobile,.dy-muse-welcome-disclaimer.mobile,.disclaimer-hide{display:none!important}
.dy-muse-welcome-disclaimer{display:flex;flex-direction:column;justify-content:center;gap:4px;min-height:10vh;padding:12px 20px;color:var(--dy-dark2);font-size:12px;font-weight:500;line-height:19px;text-align:center}
.dy-muse-welcome-disclaimer-text{white-space:pre-wrap}
.dy-muse-welcome-disclaimer-url{display:flex;justify-content:center;gap:10px}
.disclaimer-url{color:#00e!important;text-decoration:underline!important}
.dy-muse-grid-container{display:grid;grid-template-columns:repeat(6,1fr);gap:12px}
.dy-muse-grid-item{border-radius:2px;box-shadow:0 4px 4px #0000001a}
.dy-muse-grid-item:hover{box-shadow:0 6px 10px #02152d24}
.dy-muse-grid-item:nth-child(n+21){display:none!important}
.dy-muse-grid-item.suggestion{display:flex;align-items:center;grid-column:span 2;padding:0 32px;border-radius:4px;background:var(--dy-client-msg-color);cursor:pointer}
.dy-muse-grid-container .dy-muse-message-gallery-item-image,.dy-muse-grid-container .dy-muse-message-gallery-item-image img{width:100%;height:100%;margin:0}
.suggestion-container{display:flex;flex-direction:column;gap:8px;font-size:14px;font-weight:300;line-height:19px}
.dy-muse-grid-skeleton{cursor:default;animation:dy-muse-wait 1.5s ease-in-out infinite alternate}
.dy-muse-suggestions-wrapper{opacity:0}
.dy-muse-suggestions-wrapper:empty{display:none}
.dy-muse-suggestions-wrapper.desktop{position:absolute;z-index:1;width:440px;border:1px solid var(--dy-light3);border-radius:15px;background:#fff;box-shadow:0 3px 4px #02152d24;visibility:hidden;transition:opacity .3s,visibility .3s}
.dy-muse-suggestions-wrapper.mobile{position:absolute;margin-top:16px;pointer-events:none}
.dy-muse-suggestions-wrapper.show{opacity:1;visibility:visible;pointer-events:auto}
.dy-muse-suggestions-wrapper.mobile.show{position:static}
.dy-muse-suggestion-item{display:flex;align-items:center;gap:8px;padding:12px 24px;font-size:14px;line-height:20px;cursor:pointer}
.dy-muse-suggestion-item label{cursor:pointer}
.dy-muse-suggestion-item:hover{background:var(--dy-light2)}
@keyframes dy-muse-wait{from{background:#f1f2f3}to{background:#c4c5c8}}
@media (max-width:768px){
.dy-welcome-screen-content{box-sizing:border-box;width:100%}
.dy-muse-welcome-input-wrapper.desktop,.dy-muse-welcome-disclaimer.desktop{display:none!important}
.dy-muse-welcome-input-wrapper.mobile{position:absolute;right:0;bottom:0;left:0;display:flex!important;justify-content:end;gap:32px;padding:30px 20px;border-top:2px solid var(--dy-light3);border-radius:30px 30px 0 0;background:var(--dy-light);box-shadow:0 -10px 18px var(--dy-light3)}
.dy-muse-welcome-input-container{${centered};width:100%}
.dy-muse-welcome-disclaimer.mobile:not(.disclaimer-hide){display:flex!important}
.dy-muse-welcome-disclaimer{padding:0}
.dy-muse-grid-container{grid-template-columns:repeat(4,1fr)}
.dy-muse-message-input-field.new-layout{font-size:16px!important}
}
@media (max-width:480px){.suggestion-container{gap:4px;font-size:12px}.dy-muse-grid-item.suggestion{padding:0 15px}}
@media (max-width:460px){.dy-muse-message-wrapper,#dy-welcome-screen .dy-muse-message-input{width:100%}}
@media (max-height:824px){.dy-muse-welcome-input-wrapper.desktop{min-height:130px}}
@media (max-height:668px){.dy-muse-welcome-input-wrapper.desktop{min-height:100px}}
`;

export const museStyle = (isNewLayout: boolean) =>
  `${shared}${cropping}${isNewLayout ? grid : plain}`;
