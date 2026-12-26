const hosts = `
:host{--ada-line:#d1d5db;--ada-quiet:#686f7d;--ada-strong:#181a1e;--ada-link:#0859a0;--ada-focus:#4646d8;--ada-off:#e5e7eb;--ada-off-text:rgb(24 26 30/.3);--ada-danger:#b71c1c;--ada-danger-soft:#fde2e2;--ada-corner:6px;--ada-soft:20px;--ada-accent-text:var(--ada-accent-light);--ada-size:16px;--ada-lines:22px;--ada-caption:14px;--ada-caption-lines:18px;--ada-title:18px;--ada-title-lines:24px;position:fixed;z-index:var(--ownside-layer);color:var(--ada-strong);font:var(--ada-size)/var(--ada-lines) Inter,var(--ownside-font);--ownside-text:var(--ada-strong);--ownside-accent-soft:color-mix(in srgb,var(--ownside-accent) 12%,transparent)}
:host(.square){--ada-soft:10px}
:host(.small){--ada-size:14px;--ada-lines:18px;--ada-caption:12px;--ada-caption-lines:16px;--ada-title:16px;--ada-title-lines:22px}
:host(.large){--ada-size:18px;--ada-lines:24px;--ada-caption:16px;--ada-caption-lines:22px;--ada-title:20px;--ada-title-lines:26px}
:host([data-mode=dark]){--ownside-background:#181a1e;--ada-accent-text:var(--ada-accent-dark);--ada-line:#374151;--ada-quiet:#a8aeb8;--ada-strong:#fff;--ada-link:#3fa5f3;--ada-focus:#9b9bff;--ada-off:#374151;--ada-off-text:rgb(255 255 255/.3);--ada-danger:#e5534b;--ada-danger-soft:#4a1f1f}
@media (prefers-color-scheme:dark){:host([data-mode=system]){--ownside-background:#181a1e;--ada-accent-text:var(--ada-accent-dark);--ada-line:#374151;--ada-quiet:#a8aeb8;--ada-strong:#fff;--ada-link:#3fa5f3;--ada-focus:#9b9bff;--ada-off:#374151;--ada-off-text:rgb(255 255 255/.3);--ada-danger:#e5534b;--ada-danger-soft:#4a1f1f}}
:host([data-part=drawer-mask]){inset:0;background:rgb(0 0 0/.16);animation:ada-fade .2s}
:host([data-part=button]){right:24px;bottom:24px}
:host([data-part=intro]){right:24px;bottom:calc(32px + var(--ada-launcher-size,56px));max-width:min(320px,calc(100vw - 48px))}
:host([data-part=chat]){right:24px;bottom:24px;width:min(375px,calc(100vw - 48px));height:min(720px,calc(100dvh - 48px));overflow:hidden;border-radius:16px;background:var(--ownside-background);box-shadow:0 8px 32px rgb(0 0 0/.18);animation:ada-rise .2s ease-out}
:host(.left:not(.inline):not(.phone)){right:auto;left:24px}
:host([data-part=chat].inline){position:relative;inset:auto;width:100%;height:100%;border-radius:0;box-shadow:none;animation:none}
:host([data-part=chat].phone){inset:auto;top:var(--ada-top,0);left:0;width:100%;height:var(--ada-height,100dvh);border-radius:0;box-shadow:none}
:focus-visible{outline:2px solid var(--ada-focus);outline-offset:2px}
.sr{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.i{flex:none;width:24px;height:24px;fill:none;stroke:currentColor;stroke-linecap:round;stroke-linejoin:round;stroke-width:1.75}
.i.filled{fill:currentColor;stroke:none}
.i-menu{stroke-width:3.5}
button,a{-webkit-tap-highlight-color:transparent}
h1,h2,p{margin:0}
@keyframes ada-fade{from{opacity:0}}
@keyframes ada-rise{from{opacity:0;translate:0 12px}}
@keyframes ada-sheet{from{translate:0 100%}}
@keyframes ada-turn{to{rotate:360deg}}
@keyframes ada-dot{0%,60%,100%{opacity:.25}30%{opacity:1}}
@keyframes ada-shimmer{from{background-position:150% 0}to{background-position:-50% 0}}
@media (prefers-reduced-motion:reduce){*,:host{animation-duration:.01ms!important;transition-duration:.01ms!important}}
`;

const launcher = `
.launch{position:relative;display:grid;place-items:center;width:var(--ada-launcher-size,56px);height:var(--ada-launcher-size,56px);padding:0;border:0;border-radius:50%;background:var(--ada-launcher);color:var(--ada-launcher-text);box-shadow:0 2px 8px rgb(0 0 0/.2)}
.launch .i,.launch img{width:58%;height:58%;object-fit:contain}
.launch.covered{box-shadow:none}
.launch.labelled{display:flex;gap:8px;width:auto;max-width:calc(100vw - 48px);height:44px;padding:0 14px;border-radius:22px;font-weight:700}
.launch.labelled .i,.launch.labelled img{width:22px;height:22px}
.launch-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.emoji{font-size:calc(var(--ada-launcher-size,56px)*.5);line-height:1}
.count,.mark{position:absolute;top:-4px;inset-inline-end:-4px;min-width:20px;height:20px;padding:0 5px;border-radius:10px;background:#c62828;color:#fff;font-size:12px;font-weight:600;line-height:20px;text-align:center}
.mark{top:2px;inset-inline-end:2px;min-width:12px;height:12px;padding:0}
.bubbles{display:flex;flex-direction:column;align-items:flex-end;gap:8px;animation:ada-rise .2s ease-out;transition:opacity .2s}
:host(.left) .bubbles{align-items:flex-start}
.bubbles.leaving{opacity:0}
.invite{display:flex;align-items:center;gap:6px;max-width:100%;min-height:48px;padding:11px 16px;border:1px solid var(--ada-line);border-radius:24px;background:var(--ownside-background);color:var(--ada-strong);box-shadow:0 2px 12px rgb(0 0 0/.08);overflow-wrap:anywhere;text-align:start;text-decoration:none}
.invite.link{color:var(--ada-link);text-decoration:underline}
.invite .i{width:16px;height:16px}
.picture-invite{padding:0;overflow:hidden}
.picture-invite img{display:block;max-width:100%;max-height:200px}
.dismiss-bubble{display:grid;place-items:center;width:32px;height:32px;margin-bottom:8px;padding:0;border:1px solid var(--ada-line);border-radius:var(--ada-corner);background:var(--ownside-background)}
`;

const frame = `
.chat{-webkit-font-smoothing:antialiased;position:relative;display:flex;flex-direction:column;height:100%;overflow:hidden;background:var(--ownside-background);outline:0}
.bar{display:flex;flex:none;align-items:center;gap:8px;height:56px;padding:0 12px;background:var(--ada-header,var(--ownside-background));color:var(--ada-header-text,var(--ada-strong))}
.bar .title{flex:1;min-width:0;padding:0;overflow:hidden;font-size:1em;font-weight:500;text-overflow:ellipsis;white-space:nowrap}
.bar .round{width:32px;height:32px;border-radius:6px}
.bar .round .i{width:22px;height:22px}
.bar .face{display:flex}
.round{display:grid;flex:none;place-items:center;width:40px;height:40px;padding:0;border:0;border-radius:50%;background:none;color:inherit}
.round:hover{background:rgb(127 127 127/.14)}
.bar .button.outlined{min-height:32px;padding:0 12px;border-color:var(--ada-strong);color:var(--ada-strong)}
.bar .button.outlined:disabled{border-color:var(--ada-line);color:var(--ada-off-text);opacity:1}
.button.small-button.small-button{width:auto;height:32px;padding:0 12px;font-size:14px}
.avatar{display:grid;flex:none;place-items:center;width:24px;height:24px;overflow:hidden;border-radius:50%;background:var(--ownside-accent);color:var(--ownside-on-accent);font-size:var(--ada-size);font-weight:600;line-height:1}
.avatar img{width:100%;height:100%;object-fit:cover}
.avatar .i{width:75%;height:75%}
.avatar.medium{width:36px;height:36px}
.avatar.large{width:72px;height:72px;font-size:calc(var(--ada-title) + 2px)}
.alert{display:flex;align-items:center;justify-content:center;gap:8px;min-height:38px;padding:6px 16px;background:var(--ada-danger-soft);color:var(--ada-danger);font-weight:500;line-height:1.4}
.alert .i{width:20px;height:20px}
:host([data-mode=dark]) .alert{color:#ffb4ab}
.slow:not(:empty),.test-banner{display:block;flex:none;padding:8px 16px;background:#fff4d6;color:#5c4400;font-size:14px;text-align:center}
.test-banner{font-weight:600}
main:not(.bubbles){display:flex;flex:1;flex-direction:column;min-height:0;position:relative}
.screen{display:flex;flex:1;flex-direction:column;align-items:center;justify-content:center;gap:16px;min-height:0;padding:24px;overflow:auto;text-align:center}
.screen h2{font-size:18px;font-weight:600}
.screen.is-down{gap:0}
.screen.is-down p{margin:8px 0;line-height:20px}
.screen.is-down .button{width:auto;margin-top:28px;font-size:16px}
.screen.is-down>.i{width:42px;height:42px;color:var(--ada-quiet)}
.notice-image{max-width:120px;max-height:120px}
.spinner{width:32px;height:32px;border:3px solid var(--ada-line);border-top-color:var(--ownside-accent);border-radius:50%;animation:ada-turn .8s linear infinite}
.drop{position:absolute;inset:8px;display:grid;place-items:center;border:2px dashed var(--ownside-accent);border-radius:12px;background:color-mix(in srgb,var(--ownside-background) 90%,transparent);font-weight:600;pointer-events:none}
.again:not(:empty){display:flex;justify-content:center;padding:8px 16px}
.foot{flex:none;min-height:4px}
.legal{display:flex;justify-content:center;margin:0;padding:8px 12px 12px;color:var(--ada-quiet);font-size:12px;line-height:18px;list-style:none}
.legal li+li::before{display:inline-block;width:3px;height:3px;margin:0 8px;border-radius:50%;background:currentColor;content:"";vertical-align:middle}
.legal a{text-decoration:none}
.legal a:hover{text-decoration:underline}
.button{display:inline-flex;align-items:center;justify-content:center;min-height:40px;max-width:100%;padding:7px 12px;border:1px solid transparent;border-radius:var(--ada-corner);background:none;color:inherit;font-weight:500;line-height:1.5;text-align:center;text-decoration:none}
.button.primary,.sheet .button,.list .button{width:100%}
.button.primary{background:var(--ownside-accent);color:var(--ownside-on-accent)}
.button.danger{background:var(--ada-danger);color:#fff}
.button.outlined{border-color:var(--ada-line);background:var(--ownside-background)}
.button.primary:disabled{background:var(--ada-off);color:var(--ada-off-text);opacity:1}
.button.plain:hover,.button.outlined:hover{background:var(--ownside-soft)}
.strong{font-weight:600}
.small,.detail{color:var(--ada-quiet);font-size:.875em}
.small{font-size:.8125em}
.tooltip-text{position:absolute;z-index:9;max-width:calc(100% - 8px);padding:4px 8px;border-radius:4px;background:#1f2430;color:#fff;font-size:12px;line-height:18px;pointer-events:none}
`;

const messages = `
.thread{position:relative;display:flex;flex:1;flex-direction:column;min-height:0}
.log{flex:1;gap:0;min-height:0;padding:0 16px 16px;overflow:hidden auto;overscroll-behavior:contain}
.log:focus-visible{outline-offset:-2px}
.log>*{flex:none}
.end{height:1px;margin-top:-1px}
.loading-older:not(:empty){padding:8px;color:var(--ada-quiet);font-size:14px;text-align:center}
.intro{display:flex;flex-direction:column;align-items:center;gap:8px;padding:40px 16px 16px;text-align:center}
.intro .name{font-size:var(--ada-title);font-weight:600;line-height:var(--ada-title-lines)}
.intro .detail{font-size:var(--ada-caption);line-height:var(--ada-caption-lines)}
.day{margin-top:20px;padding:12px 0;color:var(--ada-quiet);font-size:var(--ada-caption);line-height:var(--ada-caption-lines);text-align:center}
.outage{margin:12px 0;color:var(--ada-quiet);font-size:14px;text-align:center}
.divider{display:flex;align-items:center;gap:8px;margin-top:12px;color:var(--ada-quiet);font-size:12px}
.divider span{flex:1;height:1px;background:var(--ada-line)}
.row{display:flex;gap:12px;align-items:flex-start;max-width:100%;margin-top:12px}
.row .content{min-width:0;max-width:100%}
.row .avatar{margin-top:0}
.row .gap{flex:none;width:24px}
.row.helper .content{flex:1;margin-block:auto;overflow-wrap:anywhere}
.row.first{margin-top:20px}
.day+.row,.day+.row.first{margin-top:0}
.row.visitor{flex-direction:column;align-items:flex-end}
.row.visitor .content{max-width:85%;overflow-wrap:anywhere}
.row.visitor .text{width:fit-content;margin-inline-start:auto;padding:8px 12px;border-radius:var(--ada-soft);background:var(--ownside-accent);color:var(--ownside-on-accent);white-space:pre-wrap}
.row.presence{flex-direction:column;align-items:center;gap:0;margin:20px 0 12px;font-size:14px;text-align:center}
.row.presence .avatar{margin-bottom:8px}
.row.presence .strong{font-size:16px}
.text p+p,.text ul,.text ol,.text table,.text blockquote,.prose>*+*{margin-top:8px}
.text ul,.text ol,.prose ul,.prose ol{margin:4px 0;padding-inline-start:16px}
.text .title,.prose .title{font-weight:600}
.content a:not(.button):not(.link-card){color:var(--ada-link)}
.visitor .text a{color:inherit!important}
pre{max-width:100%;margin:0;overflow:auto}
.prose>pre,.prose>pre+*{margin-top:0}
code{font-family:monospace;font-size:1em}
blockquote{margin:0;padding-inline-start:12px;border-inline-start:3px solid var(--ada-line)}
hr{width:100%;height:1px;margin:12px 0;border:0;background:var(--ada-line)}
.table{max-width:100%;overflow-x:auto}
table{border-collapse:collapse;font-size:14px}
th,td{padding:6px 10px;border:1px solid var(--ada-line);text-align:start}
.working{display:flex;gap:12px;align-items:center;min-height:0}
.working:not(:empty){margin-top:8px;min-height:24px}
.dots{display:inline-flex;gap:4px;padding:0 12px}
.dots i{width:4px;height:4px;border-radius:50%;background:var(--ada-quiet);animation:ada-dot 1.2s infinite}
.dots i:nth-child(2){animation-delay:.2s}
.dots i:nth-child(3){animation-delay:.4s}
.shimmer{background:linear-gradient(90deg,var(--ada-quiet) 40%,var(--ada-strong) 50%,var(--ada-quiet) 60%) 0/200% 100%;background-clip:text;-webkit-background-clip:text;color:transparent;animation:ada-shimmer 1.6s linear infinite}
.jump{position:absolute;bottom:8px;inset-inline-end:16px;display:flex;align-items:center;justify-content:center;gap:6px;min-width:40px;height:40px;padding:0 10px;border:0;border-radius:20px;background:var(--ada-strong);color:var(--ownside-background);box-shadow:0 2px 8px rgb(0 0 0/.14);opacity:0;pointer-events:none;translate:0 8px;transition:opacity .15s,translate .15s}
.jump.shown{opacity:1;pointer-events:auto;translate:0}
.jump .i{width:18px;height:18px}
.jump-text{font-size:14px}
.jump-text:empty{display:none}
.reviews{display:flex;gap:4px;margin-top:4px}
.review{width:32px;height:32px;padding:0;border:0;border-radius:6px;background:none;font-size:15px}
.review:hover:not(:disabled),.review[aria-pressed=true]{background:var(--ownside-soft);opacity:1}
.link{display:inline-flex;align-items:center;gap:4px;color:var(--ada-link);text-decoration:underline}
.link .i{width:16px;height:16px}
.link span{font-weight:500}
.link-card{display:block;color:inherit;text-decoration:none}
.link-card .line{display:block}
.link-icon{width:32px;height:32px;margin-bottom:6px;object-fit:contain}
.content .button.outlined{margin-top:8px}
.picture-button{display:block;max-width:100%;padding:0;border:0;background:none}
.picture{display:block;max-width:240px;max-height:320px;border:1px solid var(--ada-line);border-radius:var(--ada-soft);object-fit:cover}
.picture.waiting{width:240px;aspect-ratio:16/9;max-height:300px;background:var(--ownside-soft)}
.picture.missing{display:grid;place-items:center;width:240px;height:135px;background:var(--ada-off);color:var(--ada-off-text)}
.video{width:256px;max-width:100%;height:144px;overflow:hidden;border-radius:var(--ada-soft);background:var(--ada-off)}
.video :is(iframe,video){display:block;width:100%;height:100%;border:0}
.video.missing{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px}
`;

const answers = `
.chips{display:flex;flex-wrap:wrap;gap:8px}
.content>:is(.chips,.options):first-child:not(.carousel){margin-top:4px}
.chips.carousel{flex-wrap:nowrap;margin-inline:-16px;padding:2px 16px;overflow-x:auto}
.chips.carousel .chip{flex:none}
.chip{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:40px;max-width:100%;padding:8px 12px;border:1px solid var(--ada-line);border-radius:999px;background:var(--ownside-background);color:var(--ada-accent-text);font-weight:500}
.chip .i{width:18px;height:18px}
.chip:hover:not(:disabled){background:var(--ownside-accent-soft)}
.chip[aria-pressed=true]{border-color:var(--ownside-accent);background:var(--ownside-accent);color:var(--ownside-on-accent)}
.cards{display:flex;gap:12px;margin-top:0;padding:4px 12px;overflow:auto hidden;scroll-padding-inline:12px;scroll-snap-type:x mandatory;scrollbar-width:none}
.cards::-webkit-scrollbar{display:none}
.card{display:flex;flex:0 0 min(280px,80%);flex-direction:column;min-width:0;padding:0;overflow:hidden;border:1px solid var(--ada-line);border-radius:var(--ada-soft);background:var(--ownside-background);color:inherit;scroll-snap-align:center;text-align:start}
.card:first-child{scroll-snap-align:start}
.card:last-child{scroll-snap-align:end}
.card-image{flex:none;width:100%;aspect-ratio:16/9;background:var(--ownside-soft);object-fit:cover}
.card-title{padding:12px 12px 0;overflow:hidden;font-weight:600;line-height:22px;text-overflow:ellipsis;white-space:nowrap}
.card-detail{display:-webkit-box;margin:4px 12px 0;overflow:hidden;font-size:14px;line-height:18px;overflow-wrap:anywhere;-webkit-box-orient:vertical;-webkit-line-clamp:3}
button.card{padding-bottom:12px}
.card-actions{display:flex;flex-direction:column;gap:8px;margin-top:auto;padding:20px 12px 12px}
.card-actions .button{width:100%}
.log.stage .cards{margin-inline-start:20px}
.log.stage .card{flex-basis:min(280px,calc(80% + 35px))}
.card-steps:not([hidden]){display:grid;grid-template-columns:1fr auto 1fr;align-items:center;min-height:24px;margin-top:20px}
.card-steps .round{width:24px;height:24px;padding:0}
.card-steps [data-focus=card-back]{justify-self:end}
.card-steps [data-focus=card-next]{grid-column:3;justify-self:start}
.card-position{display:flex;grid-column:2;gap:4px;padding:0 16px;font-size:14px;line-height:20px;font-variant-numeric:tabular-nums}
.card-position span:not(:nth-child(2)){min-width:24px;text-align:center}
.wide.button{width:100%;margin-top:4px}
.options{display:grid;gap:4px}
.option{display:grid;gap:2px;padding:8px 12px;border:1px solid var(--ada-line);border-radius:var(--ada-corner);font-size:14px;line-height:1.4;cursor:pointer}
.option .small{font-size:12px}
.option[aria-disabled=true]{opacity:.5;cursor:default}
.option[aria-selected=true]{border-color:var(--ownside-accent);box-shadow:inset 0 0 0 1px var(--ownside-accent)}
.several{display:grid;margin:4px 0 8px}
.several+.chip:disabled{color:var(--ada-off-text);opacity:1}
.check-row{display:flex;align-items:center;gap:12px;width:100%;min-height:40px;padding:7px 8px;border:1px solid transparent;border-radius:var(--ada-corner);background:none;text-align:start}
.check-row:hover:not(:disabled){background:var(--ownside-soft)}
.box{display:grid;flex:none;place-items:center;width:24px;height:24px;border:1px solid var(--ada-quiet);border-radius:6px}
.single .box{border-radius:50%}
.single[aria-checked=true] .box{border:6px solid var(--ada-strong)}
.check-row:not(.single)[aria-checked=true] .box{border-color:var(--ownside-accent);background:var(--ownside-accent)}
.check-row:not(.single)[aria-checked=true] .box::after{width:6px;height:12px;margin-top:-3px;border:solid var(--ownside-on-accent);border-width:0 2px 2px 0;content:"";rotate:45deg}
.scale{display:flex;justify-content:center;gap:8px}
.scale.long{gap:4px}
.score{display:grid;flex:0 1 48px;place-items:center;min-width:0;height:48px;padding:0;border:1px solid var(--ada-line);border-radius:var(--ada-corner);background:var(--ownside-background);font-size:20px;font-weight:500}
.scale.long .score{height:40px;font-size:14px}
.score:hover{background:var(--ownside-soft)}
.score[aria-checked=true]{border-color:var(--ownside-background);background:var(--ownside-accent);box-shadow:0 0 0 1px var(--ownside-accent);color:var(--ownside-on-accent)}
.ends{display:flex;justify-content:space-between;max-width:272px;margin:8px auto 0;color:var(--ada-quiet);font-size:14px;line-height:18px}
.question{margin:0 0 16px;font-size:1em;font-weight:600;text-align:center}
.content:has(>.question){padding-inline-start:36px}
.reasons{display:flex;flex-wrap:wrap;justify-content:center;gap:8px}
.comment{display:block;width:100%;padding:10px 12px;border:1px solid var(--ada-quiet);border-radius:var(--ada-corner);background:var(--ownside-background);resize:vertical}
`;

const composer = `
.composer{display:block;flex:none;padding:12px;border-top:0;background:var(--ownside-background)}
.form-row{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-start}
.start{display:flex;gap:8px}
.start:empty,.files:empty,.after:empty{display:none}
.start.wide{flex:1 0 100%;margin:-12px -12px 0;width:calc(100% + 24px);max-width:none}
.queue{display:flex;flex:1;align-items:center;gap:8px;min-height:64px;padding:8px 16px;border-top:1px solid var(--ada-line)}
.queue-text{flex:1;min-width:0;font-size:14px;line-height:20px}
.queue-text span{display:block}
.attach{display:grid;flex:none;place-items:center;width:48px;height:40px;padding:0;border:1px solid var(--ada-line);border-radius:20px;background:var(--ownside-background);color:var(--ada-accent-text)}
.attach:hover:not(:disabled){background:var(--ownside-soft)}
.label{flex:1 0 100%;font-size:16px;line-height:24px}
.entry{position:relative;display:flex;flex:1;flex-wrap:wrap;align-items:flex-end;min-width:0;min-height:40px;padding:0 11px 0 12px;border:1px solid var(--ada-quiet);border-radius:var(--ada-soft);background:var(--ownside-background)}
.entry:focus-within{outline:2px solid var(--ada-focus);outline-offset:1px}
.left{flex-basis:100%;margin-top:-4px;color:var(--ada-quiet);font-size:14px;line-height:21px;text-align:end}
.left:empty{display:none}
.entry.invalid{border-color:var(--ada-danger)}
.entry :is(textarea,input){flex:1;min-width:0;min-height:38px;max-height:104px;padding:8px 0;border:0;outline:0;background:none;line-height:22px;resize:none;field-sizing:content}
.entry ::placeholder{color:var(--ada-quiet);opacity:1}
.with-files .start{align-self:flex-start}
.with-files .entry{padding-bottom:8px}
.with-files .entry textarea{flex:1 0 100%}
.with-files .send{margin:0}
.files{display:flex;flex:1 0 calc(100% - 40px);min-width:0;padding-top:11px}
.attachment{display:flex;align-items:center;gap:8px;max-width:152px;height:40px;padding:0 4px 0 8px;border:0;border-radius:6px;background:var(--ada-line);font-size:16px}
.attachment.waiting>:not(button){opacity:.5}
.attachment img,.attachment>.i{flex:none;width:24px;height:24px;border-radius:4px;object-fit:cover}
button.attachment{max-width:100%;height:36px;padding:0 8px;color:inherit}
.file-list{display:grid;gap:8px;margin:0;padding:0;list-style:none}
.file-list li{display:flex;align-items:center;gap:12px;min-height:40px;padding:0 8px}
.file-list li[aria-busy]>:not(button){opacity:.5}
.file-list :is(img,.blank,.i):not(button .i){flex:none;width:32px;height:32px;border-radius:6px;object-fit:cover}
.file-list .blank{background:var(--ownside-soft)}
.file-list .attachment-name{flex:1}
.attachment-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.remove{display:grid;flex:none;place-items:center;width:32px;height:32px;padding:0;border:0;background:none}
.remove .i{width:20px;height:20px}
.send{display:grid;flex:none;place-items:center;width:24px;height:24px;margin:7px 0;padding:0;border:0;border-radius:50%;background:var(--ada-off);color:var(--ada-off-text)}
.send:disabled{opacity:1}
.send .i{width:18px;height:18px;stroke-width:2.25}
.entry.filled .send{background:var(--ownside-accent);color:var(--ownside-on-accent)}
.entry.busy{opacity:.5}
.problem{flex:1 0 100%;display:none;color:var(--ada-danger);font-size:14px;line-height:18px;text-align:center}
.problem.shown:not(:empty){display:block}
.after{flex:1 0 100%;text-align:center}
.composer[data-kind=ended]{display:grid;gap:8px;padding:12px 16px;text-align:center}
.composer[data-kind=ended]>:empty{display:none}
.composer[data-kind=list]{max-height:60%;padding:12px;overflow:auto;border-top:1px solid var(--ada-line);border-radius:var(--ada-soft) var(--ada-soft) 0 0;box-shadow:0 -4px 16px rgb(0 0 0/.08)}
.list{display:grid;gap:12px}
.list .choices{margin-bottom:12px}
`;

const sheets = `
.shade{position:absolute;z-index:4;inset:0;width:100%;padding:0;border:0;background:rgb(0 0 0/.18);animation:ada-fade .2s;cursor:default}
.sheet{position:absolute;z-index:5;inset:auto 0 0;display:flex;flex-direction:column;gap:12px;height:auto;max-height:calc(100% - 24px);padding:12px;overflow:auto;border-radius:var(--ada-soft) var(--ada-soft) 0 0;outline:0;background:var(--ownside-background);animation:ada-sheet .2s ease-out}
.sheet.center{inset:auto 16px auto;top:50%;gap:8px;padding:16px;border-radius:var(--ada-soft);translate:0 -50%;animation:none;text-align:center}
.sheet.center h2{margin:8px 0 0;font-size:18px;font-weight:500;line-height:24px}
.sheet.center>.i{align-self:center;width:32px;height:32px;color:#b45309}
.sheet.center .message-text{color:var(--ada-quiet);padding-bottom:4px;font-size:16px;line-height:22px}
.sheet.full{inset:0;max-height:none;border-radius:0;padding-top:28px}
.sheet-bar{display:grid;grid-template-columns:40px 1fr 40px;align-items:center;min-height:40px;margin:-4px -4px 8px}
.sheet-bar h2{grid-column:2;font-size:16px;font-weight:500;line-height:24px;text-align:center}
.sheet-bar .close{grid-column:3}
.sheet-bar .back{grid-row:1;grid-column:1}
:host([dir=rtl]) :is(.i-back,.i-forward){scale:-1 1}
.rows{display:grid}
.row-button{display:flex;align-items:center;gap:12px;width:100%;height:40px;padding:0 9px;border:0;border-radius:var(--ada-corner);background:none;text-align:start}
.row-button:hover,.row-button:focus-visible{background:var(--ownside-soft)}
.row-button span{flex:1}
.sheet .legal{margin-top:-4px;padding:14px 0 4px;border-top:1px solid var(--ada-line)}
.message-text{color:var(--ada-strong);line-height:24px;text-align:center}
.sheet .message-text{padding-bottom:12px}
.email{display:grid;gap:8px}
.email input{height:40px;padding:0 12px;border:1px solid var(--ada-quiet);border-radius:var(--ada-corner);background:var(--ownside-background)}
.email input[aria-invalid=true]{border-color:var(--ada-danger)}
.line-between{flex:none;margin:4px 0}
.toasts:not(:empty){position:absolute;z-index:3;inset:auto 12px 72px}
.toasts ol{margin:0;padding:0;list-style:none}
.toast{display:flex;align-items:center;gap:8px;padding:4px 4px 4px 16px;border:1px solid var(--ada-line);border-radius:8px;background:var(--ownside-background);box-shadow:0 4px 16px rgb(0 0 0/.14);animation:ada-rise .2s ease-out;font-size:14px}
.toast-text{flex:1}
.lightbox,.frame-dialog{position:absolute;z-index:8;inset:0;display:flex;flex-direction:column;outline:0;background:var(--ownside-background)}
.lightbox{align-items:center;padding:8px;background:rgb(0 0 0/.86);color:#fff}
.lightbox-bar{display:flex;align-self:stretch;justify-content:flex-end}
.answers{display:grid;gap:8px;margin-top:8px}
.answers[hidden]{display:none}
.more{padding:0;border:0;background:none}
.form-row :is(.hint,.problem){flex:1 0 100%;margin-top:-4px;font-size:14px;line-height:18px;text-align:center}
.hint{color:var(--ada-quiet)}
:is(.hint,.form-row .problem):empty{display:none}
.lightbox-image{flex:1;min-height:0;max-width:100%;object-fit:contain}
.lightbox-steps{display:flex;gap:16px;min-height:40px}
.frame-bar{display:flex;align-items:center;gap:4px;padding:8px 8px 8px 16px;border-bottom:1px solid var(--ada-line)}
.frame-bar .strong{flex:1}
.frame-body{position:relative;flex:1;min-height:0}
.frame-body iframe{width:100%;height:100%;border:0}
.row .frame-body{width:100%;min-height:120px}
.frame-notice{position:absolute;inset:0;display:grid;place-items:center;color:var(--ada-quiet);font-size:14px;pointer-events:none}
`;

const calls = `
.send.call{background:none;color:var(--ada-strong)}
.send.call .i{width:20px;height:20px;stroke-width:1.75}
.send.call:disabled{color:var(--ada-off-text)}
:is(.round,.send,.call-row,.call-timer,.call-buttons,.call-fold,.glow,.small-button)[hidden]{display:none}
.in-call .composer{display:flex;flex-direction:column;align-items:stretch;background:none}
.call-timer{display:block;order:-1;padding-bottom:12px;font-size:16px;font-variant-numeric:tabular-nums;line-height:24px;text-align:center}
.call-row,.call-buttons{display:flex;flex:none;align-items:center;gap:8px}
.in-call .form-row{align-items:center;width:100%}
.in-call .attach{width:56px;height:56px;border-color:transparent;color:inherit}
.in-call .entry{min-height:56px;align-items:center}
.in-call .entry :is(textarea,input){overflow:hidden;white-space:pre-wrap}
.in-call .entry :placeholder-shown{white-space:nowrap}
.call-button,.call-fold{display:grid;flex:none;place-items:center;width:56px;height:56px;padding:0;border:1px solid transparent;border-radius:20px;background:var(--ownside-background);color:inherit}
.call-fold{width:32px;background:none;color:var(--ada-quiet)}
.call-button:hover,.call-fold:hover{background:var(--ownside-soft)}
.call-button .i{width:24px;height:24px}
.call-button.mute:not(.muted){box-shadow:0 0 0 calc(var(--ada-level,0)*6px) var(--ownside-accent-soft)}
.call-button.muted{border-color:var(--ada-danger);background:color-mix(in srgb,var(--ada-danger) 10%,var(--ownside-background));color:var(--ada-danger)}
.call-button.stop{background:var(--ada-danger);color:#fff}
.call-muted:not(:empty){display:flex;flex:none;align-items:center;justify-content:center;gap:8px;padding:8px 12px;background:var(--ada-danger);color:#fff;font-size:16px;line-height:22px}
.call-muted .i{width:18px;height:18px}
.call-warning:not([hidden]){display:flex;flex:none;gap:8px;padding:8px 12px;background:#fff4d1;color:#b45309;font-size:16px;line-height:22px}
.call-warning>.i{flex:none;width:20px;height:20px;margin-top:1px}
.call-warning div{display:flex;flex-direction:column;align-items:flex-start;gap:8px}
.call-note{margin-top:16px;font-size:14px;white-space:nowrap}
.call-note p{font-size:14px;overflow:hidden;max-width:80%;white-space:normal;text-align:center}
.retry{display:flex;align-items:center;gap:6px;margin-top:4px;margin-inline-start:auto;padding:0;border:0;background:none;color:var(--ada-danger);font-size:14px}
.retry .i{width:20px;height:20px}
.unsent>div{display:flex;flex-direction:column;align-items:flex-start;gap:4px;margin-top:8px}
.unsent p{margin:0;font-size:13px;line-height:16px}
.unsent .button.small-button.small-button{height:27px;padding:0 10px;font-size:14px}
.call-status:not(:empty){display:flex;flex-direction:column;align-items:center;gap:8px;margin-top:20px;color:var(--ada-quiet);font-size:14px;line-height:20px;text-align:center}
.call-menu{position:absolute;z-index:6;top:51px;inset-inline-start:11px;width:min(261px,calc(100% - 24px));padding:8px;border:1px solid var(--ada-line);border-radius:var(--ada-soft);background:var(--ownside-background);box-shadow:0 8px 24px rgb(0 0 0/.12)}
.glow{position:absolute;z-index:0;inset:0;overflow:hidden;opacity:.65;pointer-events:none}
.glow{background:radial-gradient(115% 80% at 50% 100%,color-mix(in oklab,var(--ownside-accent) 12%,transparent) 28%,transparent 90%);transition:background .9s}
.glow.compact{top:20%;bottom:-20%}
.glow i{position:absolute;border-radius:50%;filter:blur(36px);animation:ada-glow 14s ease-in-out infinite paused}
.glow i:nth-child(1){inset:auto -35% -18%;height:58%;background:color-mix(in oklab,var(--ownside-accent) 40%,var(--ownside-background))}
.glow i:nth-child(2){left:32%;bottom:4%;width:110%;height:34%;background:color-mix(in oklab,var(--ownside-accent) 72%,var(--ownside-background));rotate:-14deg}
.glow i:nth-child(3){left:4%;bottom:22%;width:60%;height:16%;background:color-mix(in oklab,var(--ownside-accent) 28%,var(--ownside-background));rotate:-10deg;animation-duration:19s}
.glow.moving i{animation-play-state:running}
@keyframes ada-glow{50%{transform:translate(-8%,4%) scaleY(1.1)}}
.in-call .glow~:not(.sheet,.call-menu,.drop){z-index:1}
.in-call :is(main,.again,.foot){background:none}
.log.stage{padding:12px 12px 44px;font-size:18px;line-height:24px}
.log.stage::before,.log.bare::after{flex:1 0 0;content:""}
.log.stage:not(.bare,.reading){mask-image:linear-gradient(to bottom,transparent,#000 160px)}
.log.stage .row,.log.stage .working:not(:empty){margin-top:16px}
.log.stage .row.visitor .text{padding:11px 16px}
.log.bare .row .avatar{display:none}
.splash{height:0}
.log.bare .intro{gap:16px;padding:24px 16px}
.log.bare .intro .name{font-size:20px;line-height:28px}
.log.stage .captions .row+.row{margin-top:0}
.log.stage .row{transition:opacity .3s}
.log.stage [data-age="2"]{opacity:.4}
.log.stage [data-age="3"]{opacity:.2}
.log.stage [data-age="4"]{opacity:.1}
.log.stage [data-age="5"]{opacity:.05}
.log.stage .row:focus-within,.log.reading .row{opacity:1}
::highlight(ownside-ada-unspoken){color:var(--ada-quiet)}
:host([data-part=call]){right:24px;bottom:24px;width:min(375px,calc(100vw - 48px))}
.call-card{position:relative;display:flex;flex-direction:column;max-height:calc(100dvh - 48px);overflow:hidden;border:1px solid var(--ada-line);border-radius:var(--ada-soft);background:var(--ownside-background);box-shadow:0 8px 32px rgb(0 0 0/.18)}
.call-card>:not(.glow){position:relative}
.call-card .glow{inset:auto 0 0;height:34%;mask-image:linear-gradient(to top,#000 45%,transparent)}
.card-said:not(:empty){min-height:0;padding:16px;overflow:hidden auto}
.card-controls{display:flex;flex:none;align-items:center;gap:8px;padding:0 16px 16px}
.card-said:empty+.card-controls{padding-top:16px}
.card-controls .call-timer{flex:1;order:0;padding:0;text-align:start}
.card-controls .call-button{width:40px;height:40px;border-color:var(--ada-line);border-radius:50%}
.card-controls .call-button.stop{border-color:transparent}
.card-controls .call-button .i{width:20px;height:20px}
.call-button .i-end{scale:1.25}
.button.soft{background:color-mix(in srgb,var(--ada-strong) 8%,var(--ownside-background))}
.button.soft:hover{background:color-mix(in srgb,var(--ada-strong) 14%,var(--ownside-background))}
.question.light{padding-top:4px;font-weight:500}
.question+.message-text.quiet{padding:4px 0 12px;color:var(--ada-quiet);font-size:14px;line-height:18px}
@media (prefers-reduced-motion:reduce){.glow i{animation:none}}
@media (forced-colors:active),(prefers-contrast:more){.glow{display:none}}
`;

export const styles =
  hosts + launcher + frame + messages + answers + composer + sheets + calls;
