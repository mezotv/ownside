/** Layout of the pages, sheets and cards that the shared chat does not have. */
export const styles = `
.launcher{bottom:calc(var(--ownside-bottom,20px) + 7px);right:calc(var(--ownside-side,20px) + 10px);width:60px;height:60px;border:0;background:radial-gradient(circle,#fff,#f5f5f5 50%,color-mix(in srgb,var(--ownside-accent) 30%,transparent)),#fff;color:var(--ownside-accent);box-shadow:0 2px 4px rgb(22 22 22/.16)}
:host([data-side=left]) .launcher{right:auto;left:calc(var(--ownside-side,20px) + 10px)}
:host([data-vertical=top]) .launcher{bottom:auto;top:var(--ownside-bottom,20px)}
.launcher.labelled{width:auto;height:48px;border-radius:24px}
:host([data-solid]) .launcher{background:linear-gradient(120deg,#ffd1c4,#e4d9ff);color:#1e242e}
.launcher.open{display:none}
.panel{bottom:calc(var(--ownside-bottom,20px) + 15px);right:calc(var(--ownside-side,20px) + 15px);width:min(384px,calc(100vw - 32px));height:calc(min(705px,100dvh - 180px) - 25px);border:0;border-radius:32px;box-shadow:2px 2px 14px rgb(0 0 0/.2)}
:host([data-side=left]) .panel{right:auto;left:calc(var(--ownside-side,20px) + 15px)}
:host([data-vertical=top]) .panel{bottom:auto;top:var(--ownside-bottom,20px)}
:host([data-large]) .panel{top:auto;bottom:20px;right:20px;width:min(max(384px,30vw + 30px),600px,calc(100vw - 32px));height:calc((100dvh - 20px)*var(--gorgias-height,.9))}
:host([data-large][data-side=left]) .panel{right:auto;left:20px}
:host([data-docked]) .panel{inset:auto 16px max(8px,env(safe-area-inset-bottom));width:auto;height:auto;max-height:85dvh;border-radius:36px;background:#fafafa;box-shadow:0 4px 12px rgb(0 0 0/.4)}
:host(:is([data-docked],[data-bar],[data-asks])) .launcher{display:none}
.panel header{flex-wrap:wrap;justify-content:flex-end;min-height:0;padding:20px 16px 12px;background:none;color:var(--ownside-text)}
header .icon{width:32px;height:32px;border:1px solid #ebecef;border-radius:50%;background:var(--ownside-background);box-shadow:0 2px 3px rgb(0 0 0/.05)}
header .icon svg{width:18px;height:18px}
header .icon:first-child{margin-inline-end:auto}
header .orders span{display:none}
header .orders.named{display:flex;align-items:center;width:auto;padding:0 12px;border-radius:40px;font-size:12px;font-weight:600}
header .orders.named[hidden],.orders.named svg{display:none}
header .orders.named span{display:inline}
header .heading{order:1;flex:1 0 100%;padding:12px 4px 0}
header .heading h2{font-size:18px;line-height:28px}
:host(:is([data-page=conversation],[data-page=home])) header h2{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
:host(:is([data-page=conversation],[data-page=home])) .heading:has(p[hidden]){position:absolute}
.panel>.body{display:flex;flex-direction:column}
.panel>.body>:not(.sheet,.home){margin-top:auto}
.log{gap:4px;padding:12px 20px 20px}
.message.visitor{max-width:65%}
.message.agent{max-width:88%}
.agent+.visitor,.visitor+.agent{margin-top:16px}
.agent+.agent .author{display:none}
.author{display:flex;align-items:center;margin-bottom:8px;padding:0;color:var(--ownside-text);font-size:12px;font-weight:600}
.author .avatar{position:relative;margin-inline-end:8px}
.initials{background:#eee;color:#767676;font-size:9px}
:host([data-online]) .initials::after,:host([data-online][data-page=home]) .composer::before{content:"";width:6px;height:6px;border-radius:50%;background:#24d69d}
:host([data-online]) .initials::after{position:absolute;inset-inline-end:0;bottom:0}
.agent .bubble{padding:0;border-radius:0;background:none;color:#424242}
.visitor .bubble{padding:8px 16px;border-radius:20px;background:linear-gradient(#fafafa,#f3f4f6);color:#1e242e}
.visitor .bubble:has(>.file){background:var(--gorgias-bubble,var(--ownside-accent));color:var(--gorgias-on-bubble,var(--ownside-on-accent))}
.message .meta{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.message:is(:hover,:focus-within,.failed):not(:has(.cards)) .meta{position:static;width:auto;height:auto;clip-path:none}
.message .actions>*{padding:8px 16px;border:1px solid #ebecef;border-radius:40px;background:var(--ownside-background);font-weight:600;box-shadow:0 2px 3px rgb(0 0 0/.05)}
.message .actions>:is([aria-label=Like],[aria-label=Dislike]){display:grid;place-items:center;width:28px;height:28px;padding:0;border:0;box-shadow:none}
.message .actions>:is([aria-label=Like],[aria-label=Dislike]):not([aria-pressed=true]){filter:grayscale(1)}
.message .actions>[aria-pressed=true]{background:#1e242e}
.message .body:has(>.cards){order:-1;margin:0 0 8px}
.message:has(.cards){width:100%;max-width:100%}
.message .cards{grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
.message .card{display:grid;align-content:start;gap:8px;padding:0;border:0;border-radius:16px;background:none}
.message .card .product{gap:4px;padding:0;border-radius:16px;outline-offset:-2px}
.message .card .product img{aspect-ratio:9/10;border-radius:16px;background:#eee;object-fit:cover}
.message .card .product>:not(img){padding:0 8px}
.agent .bubble>.file{display:inline-block;padding:16px;border:1px solid #ebecef;border-radius:16px;background:var(--ownside-background);font-weight:600;text-decoration:none}
.typing{padding:0 20px 16px}
.footer .composer{align-items:center;gap:0;min-height:46px;margin:0 16px 16px;padding:0 8px;border:1px solid #ebecef;border-radius:24px;background:var(--ownside-background);box-shadow:0 2px 3px rgb(0 0 0/.05)}
.footer .composer:has(+.privacy:not([hidden])){margin-bottom:12px}
.composer:focus-within{border-color:#3b82f6}
.composer textarea{order:-1;min-height:44px;padding:12px 8px;outline:0}
:host(:not([data-docked])) .composer:has(textarea:placeholder-shown) .icon:last-of-type:disabled,:host([data-docked]) .composer .icon:first-of-type,.composer:has(textarea:not(:placeholder-shown)) .icon:first-of-type{display:none}
.composer .icon{width:28px;height:28px}
.composer .icon svg{width:18px;height:18px}
:host([data-page=home]) .panel{background:linear-gradient(215deg,color-mix(in srgb,var(--gorgias-home-start) 45%,var(--gorgias-home-end)),var(--gorgias-home-end) 35%,color-mix(in srgb,#000 10%,var(--gorgias-home-end)));color:var(--gorgias-home-text)}
:host([data-page=home]) header .icon{border-color:rgb(235 236 239/.4);background:rgb(255 255 255/.7);color:#1e242e;box-shadow:0 4px 6px rgb(0 0 0/.08)}
:host([data-page=home]) .composer{border-color:transparent;background:rgb(255 255 255/.65);color:#1e242e;box-shadow:0 0 10px rgb(255 255 255/.15)}
:host([data-page=home][data-online]) .composer::before{order:-2;flex:none;width:8px;height:8px;margin-inline-start:8px}
:host([data-page=home]) .footer .composer{margin-bottom:20px}
:host([data-page=home]) .composer:focus-within{border-color:#3b82f6}
.composer textarea::placeholder{color:#6a6a6a;opacity:1}
:host([data-docked]) .panel header{padding:12px 12px 0}
:host([data-docked]) header .icon{border:0;background:none;box-shadow:none}
:host([data-docked]) header .icon[aria-label^=Expand]{order:-1;margin-inline-end:auto;font-size:20px}
:host([data-docked]) .log{padding:4px 16px 12px}
:host([data-docked]) .author{display:none}
:host([data-docked]) .visitor .bubble{padding:0;border-radius:0;background:none}
:host([data-docked]) .typing{padding:0 16px 12px}
:host([data-docked]) .privacy{padding-bottom:14px}
:host([data-docked]) .composer .icon:last-of-type,.dock form .icon{display:grid;flex:none;width:32px;height:32px;border-radius:50%;background:var(--ownside-accent);color:var(--ownside-on-accent)}
:host([data-docked]) .composer .icon:last-of-type:disabled,.dock form .icon:disabled{opacity:.3}
.panel .drawer{position:absolute;z-index:2;inset:auto 0 0;display:grid;gap:12px;max-height:85%;padding:16px 16px 40px;overflow:auto;border-radius:20px 20px 0 0;background:var(--ownside-background);color:var(--ownside-text);box-shadow:0 0 0 100vmax rgb(0 0 0/.35)}
.drawer p,.drawer h3,.order h3,.order h4{margin:0}
.drawer-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.drawer-body,.drawer form{display:grid;gap:12px}
.drawer label{display:grid;gap:4px;font-weight:600}
.drawer input:not([type=checkbox]){width:100%;min-height:48px;padding:9px 16px;border:1px solid #c3c8d0;border-radius:24px;background:var(--ownside-background);font-weight:400}
.code{display:grid;grid-template-columns:repeat(6,1fr);gap:8px}
.drawer .code input{padding:9px 0;border-radius:12px;text-align:center;font-size:18px}
.drawer form>.primary{min-height:48px;border-radius:24px}
.drawer form:has(:invalid,input[type=email]:placeholder-shown)>.primary{background:#8b8f96;color:#fff}
.problem{color:var(--ownside-danger)}
.problem:empty{display:none}
.hint{color:var(--ownside-muted);font-size:12px}
.plain{padding:0;border:0;background:none;text-decoration:underline}
.row{display:flex;flex-wrap:wrap;gap:8px}
.items{display:grid;gap:10px;margin:0;padding:0;list-style:none}
.item{display:flex;align-items:flex-start;gap:10px}
.item .fill{flex:1}
.line{display:flex;align-items:center;justify-content:space-between;gap:12px}
.line>:first-child{display:grid;gap:2px}
.item img{width:48px;height:48px;border-radius:8px;object-fit:cover}
.panel:has(.order){background:#fafafa}
.sheet:has(.order){padding:20px}
.order{display:grid;gap:8px;margin-bottom:20px;padding:24px 16px;border:1px solid #ebecef;border-radius:32px;background:#fafafa;box-shadow:0 2px 20px rgb(0 0 0/.04);color:#1e242e}
.order.pressable{cursor:pointer}
.order.pressable:hover{border-color:#c3c8d0}
.order .name{padding:0;border:0;background:none;color:inherit;font:inherit;text-align:start}
.order .title{font-size:16px;font-weight:600;line-height:24px}
.order section{display:grid;gap:8px}
.order section>.line>strong{color:#5c6370}
.order .items{gap:16px;margin:8px 0}
.order .item{align-items:center;gap:16px}
.order .item :is(img,.blank){flex:none;width:120px;height:120px;border:1px solid #ebecef;border-radius:16px;object-fit:cover}
.order .item .fill{display:grid;gap:4px;font-size:12px;color:#5c6370}
.order .item strong{color:#1e242e}
.order .item [data-product]{font-size:14px}
.badge-text{padding:4px 8px;border-radius:6px;background:#eef0f3;color:#5c6370;font-size:12px;font-weight:600;line-height:16px}
.badge-text[data-tone=info]{background:#e6f3ff;color:#005ea8}
.badge-text[data-tone=good]{background:#e5f7ee;color:#0b6b42}
.badge-text[data-tone=warning]{background:#fff1e2;color:#99460a}
.badge-text[data-tone=bad]{background:#fdebec;color:#b5202b}
.choices{display:flex;flex-wrap:wrap;gap:4px}
.choices .entry{flex:1;min-width:100px;padding:6px 12px;font-size:12px;font-weight:600;text-align:center;box-shadow:0 2px 3px rgb(0 0 0/.05)}
.rest,.totals{display:grid;gap:8px}
.rest{gap:16px;margin-top:12px}
.totals{gap:4px;color:#5c6370}
.tracking{display:grid;gap:8px;margin-bottom:8px}
.tracking .caption{margin-bottom:8px;color:#737a87;font-size:11px;font-weight:600;letter-spacing:.05em;text-transform:uppercase}
.tracking .date{margin-bottom:16px;font-size:20px;font-weight:600;line-height:28px}
.tracking .link{display:flex;align-items:center;gap:4px}
.steps{display:grid;margin:0;padding:0;list-style:none}
.steps li{position:relative;display:grid;gap:4px;padding:0 0 16px 24px}
.steps li::before{content:"";position:absolute;top:6px;left:0;width:8px;height:8px;border-radius:50%;background:#c3c8d0}
.steps .now::before{top:2px;left:-5px;box-sizing:border-box;width:18px;height:18px;border:3px solid #fff;background:#1e242e;box-shadow:0 1px 4px rgb(0 0 0/.3)}
.steps .now:not(:last-child)::after{content:"";position:absolute;top:20px;bottom:-6px;left:3px;border-left:2px solid #d9d9d9}
.steps small{color:#737a87}
.steps p{margin:12px 0 0;overflow-wrap:break-word}
.steps .next strong{color:#737a87;font-weight:400}
.steps.good .now{color:#0b6b42}
.steps.good .now::before{background:#0b6b42}
.steps.bad .now::before{background:#b5202b}
.notice{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 16px 8px;padding:8px 12px;border:1px solid #ebecef;border-radius:12px;background:var(--ownside-background);box-shadow:0 2px 3px rgb(0 0 0/.05)}
.notice[hidden]{display:none}
.notice .icon{width:28px;height:28px}
dl{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin:0}
dt{color:var(--ownside-muted)}
dd{margin:0;overflow-wrap:anywhere}
.home{flex:1;display:flex;flex-direction:column;align-items:flex-start;gap:12px;padding:8px 20px 4px}
.logo{align-self:center;max-width:100%;max-height:64px;object-fit:contain}
.greeting{align-self:stretch;margin:0 0 auto;font-size:18px;font-weight:600;line-height:28px;text-align:center}
.greeting:empty{display:block}
.entry{padding:9px 16px;border:1px solid #ebecef;border-radius:40px;background:var(--ownside-background);color:var(--ownside-text);font-weight:500;text-align:start}
.entry:hover{background:var(--ownside-soft)}
.home .entry{border-color:rgb(235 236 239/.4);background:rgb(255 255 255/.7);color:#1e242e;box-shadow:0 4px 6px rgb(0 0 0/.08)}
.privacy{display:block;width:100%;padding:0 12px 23px;border:0;background:none;color:inherit;font-size:12px;text-align:center;text-decoration:underline}
:is(.campaign,.starters){position:fixed;z-index:var(--ownside-layer);bottom:calc(var(--ownside-bottom,20px) + 70px);right:var(--ownside-side,20px);display:grid;gap:10px;width:min(340px,calc(100vw - 32px));max-height:calc(100dvh - 120px);padding:14px;overflow:auto}
:host([data-side=left]) :is(.campaign,.starters){right:auto;left:var(--ownside-side,20px)}
:host([data-vertical=top]) :is(.campaign,.starters){bottom:auto;top:calc(var(--ownside-bottom,20px) + 70px)}
.campaign{width:min(385px,calc(100vw - 32px));right:calc(var(--ownside-side,20px) + 15px);bottom:calc(var(--ownside-bottom,20px) + 96px);gap:8px;padding:20px;border:0;border-radius:16px;box-shadow:0 3px 15px rgb(0 0 0/.15)}
.campaign>.row{flex-wrap:nowrap;align-items:center;font-size:14px}
.campaign>.row strong{font-weight:500}
.campaign>.row .icon{flex:none;width:28px;height:28px;margin-inline-start:auto}
.campaign .initials{width:32px;height:32px;font-size:12px}
.campaign>.bubble{padding:0;background:none}
.campaign>.secondary{padding:12px;border:0;border-radius:4px;background:#eee;color:#6a6a6a;text-align:start}
.starters{justify-items:end;gap:8px;padding:0;width:auto;max-width:min(400px,calc(100vw - 32px));font:14px/1.45 var(--ownside-font)}
:host([data-side=left]) .starters{justify-items:start}
.starters .entry{width:auto;border-radius:20px;box-shadow:0 2px 12px rgb(0 0 0/.12)}
:host([data-bar]) :is(.campaign){bottom:84px}
.engagement{position:fixed;z-index:var(--ownside-layer);bottom:calc(var(--ownside-bottom,20px) + 68px);right:var(--ownside-side,20px);display:flex;flex-direction:column;align-items:flex-end;gap:8px;max-width:min(400px,calc(100vw - 32px));font:14px/1.45 var(--ownside-font)}
:host([data-side=left]) .engagement{right:auto;left:var(--ownside-side,20px);align-items:flex-start}
:host([data-vertical=top]) .engagement{bottom:auto;top:calc(var(--ownside-bottom,20px) + 68px)}
.engagement .entry{width:auto;height:48px;border-radius:24px;box-shadow:0 2px 12px rgb(0 0 0/.12)}
.cards{display:grid;gap:8px}
.card .product{display:grid;gap:6px;width:100%;padding:0;border:0;background:none;color:inherit;text-align:start;cursor:pointer}
.card .product img{width:100%;aspect-ratio:1;border-radius:8px;object-fit:contain}
.message .body{display:grid;gap:8px;width:100%}
.video{position:relative;aspect-ratio:16/9}
.video :is(iframe,video){position:absolute;inset:0;width:100%;height:100%;border:0}
.picker,.picker fieldset{display:grid;gap:8px}
.picker fieldset{margin:0;padding:0;border:0}
.picker legend{padding:0 0 6px;font-weight:600}
.drawer .chip{display:block;padding:7px 12px;border:1px solid var(--ownside-line);border-radius:18px;font-weight:400;cursor:pointer}
.chip:has(:checked){border-color:var(--ownside-accent);box-shadow:inset 0 0 0 1px var(--ownside-accent)}
.chip:has(:focus-visible){outline:2px solid var(--ownside-accent);outline-offset:2px}
.chip.unavailable{color:var(--ownside-muted);text-decoration:line-through}
.drawer .choice{display:flex;gap:8px;font-weight:400}
.drawer .choice input{width:auto}
.drawer h2{margin:0;font-size:18px}
.gallery{display:grid;gap:8px}
.gallery>button{padding:0;border:0;background:none;cursor:zoom-in}
.gallery :is(img,video){width:100%;max-height:320px;border-radius:12px;object-fit:contain}
.steps-row{display:flex;align-items:center;justify-content:center;gap:12px}
.large{position:fixed;z-index:3;inset:0;display:grid;align-content:center;gap:12px;padding:20px;background:var(--ownside-background)}
.gallery .large :is(img,video){max-height:80dvh}
.large>.icon{position:absolute;top:12px;right:12px}
.description.clamped{display:-webkit-box;overflow:hidden;-webkit-box-orient:vertical;-webkit-line-clamp:4}
.counter{display:flex;align-items:center;gap:4px}
.drawer .counter input{width:56px;text-align:center}
.campaign .drawer{display:grid;gap:12px}
.campaign img{max-width:100%;border-radius:8px}
.campaign p{margin:0}
.offer{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px;border:1px dashed var(--ownside-accent);border-radius:10px}
.ask{position:fixed;z-index:var(--ownside-layer);bottom:var(--ownside-bottom,20px);right:var(--ownside-side,20px);display:flex;align-items:center;gap:8px;width:min(400px,calc(100vw - 32px));border:0;background:none;box-shadow:none}
:host([data-side=left]) .ask{right:auto;left:var(--ownside-side,20px)}
:host([data-vertical=top]) .ask{bottom:auto;top:var(--ownside-bottom,20px)}
.ask [role=group]{position:relative;flex:1;display:flex;align-items:center;min-height:50px;padding:0 6px 0 16px;border:1px solid var(--ownside-line);border-radius:25px;background:var(--ownside-background);box-shadow:0 4px 16px rgb(0 0 0/.16)}
.ask .hint{position:absolute;inset-inline-start:16px;font-size:16px;pointer-events:none}
.ask textarea{flex:1;max-height:150px;padding:12px 0;border:0;outline:0;resize:none;background:none;font-size:16px;field-sizing:content}
.ask .end{width:50px;height:50px;flex:none;border-radius:50%;background:var(--ownside-accent);color:var(--ownside-on-accent)}
.dock{position:fixed;z-index:var(--ownside-layer);inset:auto 0 max(36px,env(safe-area-inset-bottom));display:grid;justify-items:center;gap:8px;padding:0 12px;font:16px/1.4 var(--ownside-font);pointer-events:none}
.dock>*{pointer-events:auto}
.dock form{display:flex;align-items:center;gap:4px;width:min(100%,322px);height:46px;padding:0 6px 0 16px;border:1px solid #ebecef;border-radius:23px;box-shadow:0 4px 12px rgb(0 0 0/.3)}
.dock form input{flex:1;min-width:0;border:0;outline:0;background:none;font-size:16px}
.dock .small{position:relative;width:48px;height:48px;border-radius:50%;background:var(--ownside-accent);color:var(--ownside-on-accent);box-shadow:0 6px 20px rgb(0 0 0/.24)}
.dock .menu{display:grid;justify-items:center;gap:8px;width:100%}
.dock .menu:empty{display:none}
.dock .entry{width:auto;border-radius:20px;box-shadow:0 2px 12px rgb(0 0 0/.12)}
@media (max-width:480px){:host(:not([data-docked])) .panel{inset:0;width:100%;height:100dvh;border-radius:0}
:host(:not([data-docked])) header .icon:not(.named){width:40px;height:40px}}
`;
