const base = `
.fc-root{--fc-accent:var(--ownside-accent);--fc-ink:rgb(62,62,64);--fc-dim:rgb(119,120,122);--fc-faint:rgb(155,156,158);--fc-rule:rgb(232,234,237);--fc-fill:rgb(243,244,246);color:var(--fc-ink);font:400 14px/20px Inter,var(--ownside-font);text-align:start}
.fc-root button{margin:0;padding:0;border:0;background:none;text-align:inherit}
.fc-root svg{display:block;flex:none}
.fc-icon{position:relative;display:grid;flex:none;place-items:center;color:inherit}
.fc-icon::before{position:absolute;inset:-6px;content:""}
[data-tip]{position:relative}
[data-tip]:hover::after{position:absolute;z-index:3;top:calc(100% + 8px);right:-6px;width:max-content;max-width:200px;padding:4px 8px;border-radius:6px;background:rgb(25,25,26);color:#fff;content:attr(data-tip);font:400 12px/16px Inter,var(--ownside-font);pointer-events:none}
.fc-composer [data-tip]:hover::after{top:auto;bottom:calc(100% + 8px)}
.fc-composer .fc-attach[data-tip]:hover::after,.fc-back[data-tip]:hover::after{right:auto;left:-6px}
.fc-help [data-tip]:hover::after,.fc-privacy [data-tip]:hover::after,.fc-ai:hover::after{right:auto;left:0}
.fc-privacy [data-tip]:hover::after{right:0;left:auto}
`;

const frame = `
.fc-window{position:fixed;z-index:var(--ownside-layer);bottom:var(--fc-bottom);right:var(--fc-side);display:flex;flex-direction:column;width:384px;height:641px;overflow:hidden;border-radius:6px;background:#fff;box-shadow:0 0 20px rgba(128,128,128,.25)}
.fc-root[data-fade] .fc-window{animation:fc-fade .25s ease-in-out}
@keyframes fc-fade{from{opacity:0}}
.fc-intro{display:none}
.fc-root[data-wide] .fc-window{width:660px;height:720px}
.fc-root[data-tall] .fc-window{height:calc(100% - 2*var(--fc-bottom))}
.fc-root[data-full] .fc-window{inset:0;width:100%;height:var(--fc-height,100%);border-radius:0}
.fc-root[data-left] .fc-window{right:auto;left:var(--fc-side)}
.fc-header{position:relative;z-index:1;display:flex;flex:none;align-items:center;height:72px;padding:16px 16px 16px;border-radius:6px 6px 0 0;background:var(--fc-accent);box-shadow:0 2px 7px rgba(0,0,0,.1);color:var(--fc-on)}
.fc-root[data-full] .fc-header{border-radius:0}
.fc-header .fc-icon{margin-inline-start:14px}
.fc-header .fc-close{margin-inline-start:17px}
.fc-header .fc-back{margin-inline:0 12px}
.fc-logo{width:40px;height:40px;margin-inline-end:12px;border-radius:50%;object-fit:cover}
.fc-title{flex:1;min-width:0;margin-inline-end:-5px}
.fc-name,.fc-subtitle{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fc-name{font-size:16px;font-weight:700}
.fc-subtitle{font-size:12px;line-height:16px}
.fc-cover{position:absolute;z-index:4;inset:0;display:grid;place-items:center;background:rgba(0,0,0,.1)}
.fc-dialog{width:300px;max-width:calc(100% - 32px);border-radius:16px;background:#fff}
.fc-dialog-title{padding:10px;border-bottom:1px solid var(--fc-rule);color:rgb(25,25,26);font-weight:500;line-height:17px;text-align:center}
.fc-dialog-text{min-height:80px;padding:20px 8px 20px 20px}
.fc-dialog-actions{display:flex;gap:10px;align-items:center;justify-content:flex-end;padding:20px}
.fc-root .fc-plain,.fc-root .fc-strong,.fc-root .fc-pill{padding:7px 10px;border-radius:100px;font-weight:600;line-height:17px}
.fc-root .fc-plain,.fc-root .fc-pill{border:1px solid var(--fc-rule);background:#fff}
.fc-root .fc-strong{background:var(--fc-accent);color:var(--fc-on)}
.fc-plain:hover,.fc-pill:hover{background:var(--fc-fill)}
.fc-privacy{flex:none;padding:12px 20px 0}
.fc-privacy-box{display:flex;gap:8px;align-items:center;padding:12px 14px 12px 12px;border-radius:8px;background:var(--fc-rule);font-size:12px;line-height:16px}
.fc-privacy-box>span{flex:1}
.fc-privacy a{color:rgb(54,127,238);text-decoration:none}
.fc-tabs{display:flex;flex:none;height:64px;margin-top:12px;border-top:1px solid var(--fc-rule);color:#000}
.fc-root .fc-tab{position:relative;display:flex;flex:1;gap:8px;align-items:center;justify-content:center;line-height:17px}
.fc-tab-icon{margin-inline-start:4px}
.fc-tab[aria-selected=true] .fc-tab-icon{margin-inline-start:0}
.fc-tab+.fc-tab{border-inline-start:1px solid var(--fc-rule)}
.fc-tab[aria-selected=true]{gap:4px;font-weight:700}
.fc-tab-icon{display:grid;place-items:center}
.fc-tab[aria-selected=true] .fc-tab-icon{width:36px;height:36px;border-radius:50%;background:color-mix(in srgb,var(--fc-accent) 10%,#fff);color:var(--fc-accent)}
`;

const thread = `
.fc-thread{position:relative;flex:1;min-height:0}
.fc-scroll{height:100%;overflow:hidden auto;overscroll-behavior:contain;outline-offset:-2px}
.fc-inner{display:flex;flex-direction:column;min-height:100%;padding:16px}
.fc-list{display:block}
.fc-group{display:flex;flex-direction:column;margin-top:16px}
.fc-group.fc-visitor{align-items:flex-end;margin-top:20px}
.fc-author{display:flex;gap:4px;align-items:center;height:16px;margin:0 0 4px 46px;color:var(--fc-dim);font-size:12px;line-height:16px}
.fc-ai{color:var(--fc-dim)}
.fc-ai svg{width:14px;height:14px}
.fc-bubbles{position:relative;display:flex;flex-direction:column;gap:4px;align-items:flex-start;max-width:100%}
.fc-agent .fc-bubbles{padding-inline-start:34px}
.fc-visitor .fc-bubbles{align-items:flex-end;padding-inline-start:46px}
.fc-avatar{position:absolute;top:2px;left:0;width:30px;height:30px;overflow:hidden;border-radius:50%;background:rgb(158,171,186)}
.fc-avatar img{display:block;width:100%;height:100%;object-fit:cover}
.fc-bubble{max-width:100%;padding:8px 12px;border-radius:4px 20px 20px 20px;background:rgba(29,52,75,.07);overflow-wrap:anywhere}
.fc-bubble.fc-first,.fc-bubble.fc-alone{border-radius:20px 20px 20px 4px}
.fc-visitor .fc-bubble{border-radius:20px 4px 20px 20px;background:var(--fc-accent);color:var(--fc-on)}
.fc-visitor .fc-bubble.fc-last,.fc-visitor .fc-bubble.fc-alone{border-radius:20px 20px 4px 20px}
.fc-text{white-space:pre-wrap}
.fc-text :is(p,ul,ol,h1,h2,h3,h4,h5,h6,blockquote,pre){margin:0 0 8px}
.fc-text :is(ul,ol){padding-inline-start:20px;white-space:normal}
.fc-text :is(h1,h2,h3,h4,h5,h6){font-size:14px;line-height:20px}
.fc-text :is(p,ul,ol,h1,h2,h3,h4,h5,h6,blockquote,pre):last-child{margin-bottom:0}
.fc-text img{max-width:100%;border-radius:8px}
.fc-text pre{overflow:auto}
.fc-time{margin:8px 0 0 46px;color:var(--fc-faint);font-size:12px;line-height:12px}
.fc-visitor .fc-time{margin-inline-start:0}
.fc-time.fc-failed{color:rgb(183,34,21)}
.fc-image img{display:block;max-width:220px;max-height:220px;border-radius:8px}
.fc-file{position:relative;display:flex;align-items:center;width:160px;height:48px;padding:0 11px 0 7px;border:1px solid rgb(212,214,217);border-radius:8px;background:#fff;color:var(--fc-ink);text-decoration:none}
.fc-file-icon{width:18px;margin-inline-end:7px;color:var(--fc-dim)}
.fc-file-text{flex:1;min-width:0;padding-top:3px}
.fc-file-name{display:block;margin-bottom:-3px;overflow:hidden;font-weight:600;line-height:20px;text-overflow:ellipsis;white-space:nowrap}
.fc-file-size{display:block;width:max-content;color:var(--fc-dim);font-size:11px;line-height:16px}
.fc-file progress{display:block;width:100%;height:4px;margin-top:6px;accent-color:var(--fc-accent)}
.fc-download{position:absolute;top:11px;right:9px;width:24px;height:24px;border-radius:50%;background:var(--fc-ink);color:#fff;opacity:0}
.fc-download svg{padding:3px}
.fc-file:is(:hover,:focus-visible) .fc-download{opacity:1}
.fc-more{display:block;margin-top:10px;color:var(--fc-dim);font-size:12px}
.fc-reference{display:flex;gap:8px;align-items:center;width:fit-content;max-width:100%;min-height:42px;margin:4px 0;padding:8px;border:2px solid rgb(229,230,235);border-radius:8px;background:#fff;color:var(--fc-ink);text-decoration:none}
.fc-reference-title{overflow:hidden;font-weight:700;text-overflow:ellipsis;white-space:nowrap}
.fc-answers{display:grid;gap:8px;white-space:normal}
.fc-answer-label{font-weight:600}
.fc-typing{display:flex;gap:8px;align-items:center;width:fit-content;height:36px;margin:16px 0 0 34px;padding:8px 12px;border-radius:20px 20px 20px 4px;background:rgba(29,52,75,.07)}
.fc-dots{display:flex;gap:4px}
.fc-dots i{width:6px;height:6px;border-radius:50%;background:var(--fc-faint);animation:fc-dot 1.2s infinite ease-in-out}
.fc-dots i:nth-child(2){animation-delay:.15s}
.fc-dots i:nth-child(3){animation-delay:.3s}
.fc-typing-text{color:var(--fc-dim);font-size:12px}
.fc-typing-text:empty{display:none}
@keyframes fc-dot{50%{opacity:.35;transform:translateY(-3px)}}
.fc-choices{display:flex;flex-wrap:wrap;gap:12px;justify-content:flex-end;margin-top:auto;padding-top:20px}
.fc-root .fc-choice{max-width:100%;padding:6px 12px;border:1px solid var(--fc-accent);border-radius:100px;background:#fff;color:rgb(25,25,26);font-size:16px;line-height:18px;overflow-wrap:anywhere}
.fc-root .fc-choice:hover{background:var(--fc-accent);color:var(--fc-on)}
.fc-root .fc-down{position:absolute;right:24px;bottom:20px;width:30px;height:30px;border:1px solid rgb(236,236,238);border-radius:12px;background:#fff;box-shadow:0 3px 10px rgba(0,0,0,.1);opacity:0;pointer-events:none;transition:opacity .15s}
.fc-root .fc-down.fc-away{opacity:1;pointer-events:auto}
`;

const forms = `
.fc-custom{display:flex;flex-direction:column;align-items:flex-end;margin-top:16px}
.fc-card{display:grid;gap:16px;width:264px;padding:16px 16px 16px 14px;border:1px solid rgb(212,214,217);border-radius:20px;background:#fff;box-shadow:0 2px 8px rgba(0,0,0,.09)}
.fc-row{display:grid;gap:6px;min-width:0}
.fc-label{color:var(--fc-dim);font-size:13px;font-weight:600;line-height:16px}
.fc-star{padding-inline-start:3px;color:rgb(233,72,58)}
input.fc-field{width:100%;height:30px;padding:7px 8px;border:2px solid transparent;border-radius:6px;background:var(--fc-fill);color:rgb(25,25,26);line-height:17px}
[data-webview] input.fc-field{font-size:16px}
input.fc-field:focus{border-color:var(--fc-accent);outline:0}
.fc-problem{color:rgb(183,34,21);font-size:12px;line-height:16px}
.fc-problem:empty{display:none}
.fc-root .fc-submit{height:30px;margin-top:12px;padding:7px 14px;border-radius:15px;background:var(--fc-accent);box-shadow:0 1px 1px rgba(0,0,0,.04);color:var(--fc-on);font-weight:600;line-height:16px}
.fc-root .fc-submit:disabled{background:rgb(212,214,217);color:var(--fc-dim);opacity:1}
.fc-dropdown{position:relative}
.fc-root .fc-select{display:flex;gap:6px;align-items:center;width:100%;height:30px;padding:7px 8px;border-radius:6px;background:var(--fc-fill);color:var(--fc-dim);font-size:13px;line-height:16px}
.fc-caption{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fc-options{position:absolute;z-index:3;top:calc(100% + 4px);right:0;min-width:100%;max-height:200px;overflow:auto;padding:4px;border:1px solid var(--fc-rule);border-radius:8px;background:#fff;box-shadow:0 6px 15px rgba(128,128,128,.35)}
.fc-row:nth-last-child(-n+3) .fc-options{top:auto;bottom:calc(100% + 4px)}
.fc-options-title{padding:6px 8px;color:var(--fc-dim);font-size:12px;line-height:16px;white-space:nowrap}
.fc-root .fc-option{display:block;width:100%;padding:6px 8px;border-radius:4px;color:rgb(25,25,26);font-size:13px;line-height:16px;white-space:nowrap}
.fc-option:is(:hover,:focus-visible){background:var(--fc-fill)}
.fc-details{position:relative;flex:none;margin-top:auto;font-size:16px}
.fc-ask{position:relative}
.fc-ask :is(input,textarea){display:block;width:100%;height:50px;padding:4px 20px 15px;border:0;border-top:1px solid rgba(29,52,75,.07);border-radius:0;background:#fff;color:var(--fc-ink);line-height:normal;outline-offset:-2px}
.fc-ask textarea{height:162px;padding:15px 20px;resize:none}
.fc-ask :is(input,textarea)::placeholder,.fc-draft::placeholder{color:var(--fc-faint);opacity:1}
.fc-mark{position:absolute;top:15px;right:20px;color:rgb(183,34,21)}
.fc-error{position:relative;height:16px;margin-top:-14px;padding:0 0 0 20px;color:rgb(183,34,21);font-size:12px;line-height:15px;pointer-events:none}
.fc-details-row{display:flex;gap:15px;align-items:center;height:42px;padding:0 18px 6px 21px}
.fc-details-row>:first-child{margin-inline-start:auto}
.fc-details-row .fc-error{margin:0 auto 0 0;padding:0}
.fc-details-row .fc-error+*{margin-inline-start:0}
.fc-details-row .fc-attach-box{margin-inline-end:-11px}
.fc-details-row .fc-icon:last-child{color:var(--fc-accent)}
.fc-email-bar{display:flex;align-items:center;padding:12px 20px 12px 12px;background:rgb(236,238,241);color:rgb(136,152,170);font-size:12px;line-height:17.4px}
.fc-email-bar span{flex:1}
.fc-root .fc-notify{font-weight:700;text-decoration:underline}
.fc-email{position:absolute;z-index:2;right:0;bottom:0;left:0;padding:20px;background:#fff;box-shadow:0 -2px 10px rgba(0,0,0,.08);color:rgb(110,122,137)}
.fc-email h4{margin:0;font-size:12px;font-weight:700;line-height:15px;text-transform:uppercase}
.fc-email p{margin:11.2px 0;font-weight:500;line-height:23.8px}
.fc-email-row{display:flex;height:35px}
.fc-email-row input{flex:1;min-width:0;padding:8px 10px;border:1px solid rgb(210,212,214);border-right:0;border-radius:4px 0 0 4px;background:#fff}
.fc-email-row input[aria-invalid]{border-color:rgb(183,34,21)}
.fc-root .fc-email-row button{padding:9px 12px;border-radius:0 4px 4px 0;background:var(--fc-accent);color:var(--fc-on);font-size:12px;line-height:17px}
.fc-email-row:has(input:placeholder-shown) button{opacity:.6}
.fc-root .fc-later{display:block;margin:23px auto 0;color:rgb(158,171,186);font-size:12px;font-weight:700;line-height:15px;text-decoration:underline}
.fc-composer{flex:none}
.fc-row-write{display:flex;align-items:flex-end;padding:8px 16px 0}
.fc-attach-box{width:36px;overflow:clip;overflow-clip-margin:40px;transition:width .15s,opacity .15s}
.fc-root .fc-attach{width:30px;height:36px}
.fc-composer.fc-pressed .fc-attach-box{width:0;opacity:0;pointer-events:none}
.fc-box{position:relative;display:flex;flex:1;align-items:flex-end;min-width:0;padding:1px;border:1px solid transparent;border-radius:18px;background:var(--fc-fill)}
.fc-box:focus-within{border-color:var(--fc-accent);background:#fff}
.fc-draft{flex:1;min-width:0;height:32px;max-height:120px;padding:6px 10px;border:0;background:none;font-size:16px;line-height:20px;outline:0;resize:none}
.fc-root .fc-send{width:32px;height:32px;padding-inline-start:4px;color:var(--fc-accent)}
.fc-powered{margin-top:12px;color:var(--fc-dim);font-size:11px;line-height:13px;text-align:center}
.fc-powered a{font-weight:600;text-decoration:none}
.fc-ended{flex:none;padding:24px 16px 12px;text-align:center}
.fc-ended-text{margin-bottom:23px}
.fc-root .fc-start{padding:7px 14px;border-radius:10px;background:var(--fc-accent);color:var(--fc-on);font-weight:600;line-height:16px}
`;

const pages = `
.fc-history{flex:1;min-height:0;overflow:auto}
.fc-root .fc-conversation{position:relative;display:grid;grid-template-columns:1fr auto;gap:4px 0;width:calc(100% - 32px);height:73px;margin-inline:16px;padding:18px 20px 16px 38px;border-bottom:1px solid var(--fc-rule);line-height:17px}
.fc-conversation:hover{background:var(--fc-fill)}
.fc-dot{position:absolute;top:23.5px;left:25px;width:6px;height:6px;border-radius:50%;background:var(--fc-accent)}
.fc-sender,.fc-latest{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fc-sender{color:rgb(25,25,26);font-weight:700}
.fc-age{color:var(--fc-dim);font-size:11px;line-height:13px;padding-top:4px}
.fc-latest{grid-column:1/-1;color:var(--fc-dim)}
.fc-help{display:flex;flex:1;flex-direction:column;min-height:0;color:#000}
.fc-help-bar{flex:none;padding:16px}
.fc-search-box{position:relative;display:block;flex:1}
.fc-search-box svg{position:absolute;top:7px;left:8px;color:var(--fc-dim)}
.fc-help-search{width:100%;height:30px;padding:0 0 0 30px;border:0;border-radius:6px;background:var(--fc-fill)}
.fc-help-line{display:flex;align-items:center;min-height:26px}
.fc-search-box+.fc-help-line{margin-top:16px}
.fc-help-line>.fc-icon{margin-inline:7px 15px}
.fc-help-bar:has(+.fc-flush) .fc-icon{margin-inline-start:3px}
.fc-help-line>.fc-language{margin-inline-start:auto}
.fc-help-title{flex:1;font-size:16px;line-height:18px}
.fc-help-title+.fc-language{margin-inline-start:8px}
.fc-root .fc-language .fc-select{height:26px;padding:5px 7px;color:#000;font-size:12px}
.fc-help-body{flex:1;min-height:0;overflow:auto;padding:0 16px}
.fc-help-body.fc-flush{padding:0;overflow:hidden}
.fc-article{display:block;width:100%;height:100%;border:0}
.fc-root .fc-help-row{display:flex;gap:16px;align-items:center;width:100%;padding:8px 0;color:#000;text-decoration:none}
.fc-tile{display:grid;flex:none;place-items:center;width:40px;height:40px;border-radius:8px;background:var(--fc-rule)}
.fc-tile svg{width:20px;height:20px}
.fc-tile.fc-outline{border:1px solid var(--fc-rule);background:#fff}
.fc-help-text{flex:1;min-width:0}
.fc-help-name{display:flex;gap:4px;align-items:center;font-weight:700}
.fc-outline+.fc-help-text .fc-help-name{font-weight:500}
.fc-help-name>span{min-width:0;overflow-wrap:anywhere}
.fc-counts{display:flex;gap:12px;margin-top:4px;color:var(--fc-dim);font-size:12px;line-height:12px}
.fc-count{display:flex;align-items:center;white-space:pre}
.fc-count svg{margin-inline-end:4px}
.fc-help-about{display:block;color:var(--fc-dim);font-size:12px;line-height:15px}
.fc-match{background:#ff0}
.fc-outline+.fc-help-text .fc-help-name:has(.fc-match){color:rgb(25,25,26);font-weight:600}
.fc-help-name svg{width:16px;height:16px}
.fc-help hr{margin:20px 0 8px;border:0;border-top:1px solid var(--fc-rule)}
.fc-help-section{margin:0 0 8px;padding-top:8px;color:var(--fc-dim);line-height:24px}
.fc-help-body:has(.fc-help-intro){margin-top:-12px}
.fc-help-intro{margin:0 0 16px;padding-inline-start:28px;color:var(--fc-dim);line-height:17px}
.fc-help-end{height:1px}
.fc-help-problem{padding:40px 16px;text-align:center}
.fc-skeleton{height:40px;margin:8px 0 16px;border-radius:8px;background:var(--fc-fill);animation:fc-wait 1.2s infinite alternate}
@keyframes fc-wait{to{opacity:.4}}
`;

const outside = `
.fc-root .fc-launcher{position:fixed;z-index:var(--ownside-layer);bottom:var(--fc-bottom);right:var(--fc-side);display:block;width:56px;height:56px;border-radius:50%;background:var(--fc-accent);box-shadow:0 5px 11px rgba(0,0,0,.2);color:var(--fc-on)}
.fc-launcher:hover{filter:brightness(.95)}
.fc-root .fc-count-badge{position:fixed;z-index:calc(var(--ownside-layer) + 1);right:calc(var(--fc-side) - 3px);bottom:calc(var(--fc-bottom) + 39px);min-width:22px;height:22px;padding:0 5px;border-radius:11px;background:rgb(255,75,81);box-shadow:0 2px 2px rgba(0,0,0,.2);color:#fff;font-size:12px;line-height:22px;text-align:center;pointer-events:none}
.fc-push{position:fixed;z-index:var(--ownside-layer);right:var(--fc-side);bottom:calc(var(--fc-bottom) + 77px);width:300px;padding:12px 30px 12px 12px;border-radius:12px;background:#fff;box-shadow:0 6px 15px rgba(128,128,128,.35);cursor:pointer}
.fc-root .fc-push-close{position:absolute;top:22px;right:18px;color:var(--fc-dim)}
.fc-push-author{display:flex;gap:8px;align-items:center;height:30px;color:var(--fc-faint);font-size:12px;line-height:15px}
.fc-push-face{width:30px;height:30px;border-radius:50%;object-fit:cover}
.fc-root .fc-push-text{display:-webkit-box;width:100%;margin:12px 0;overflow:hidden;color:rgb(110,122,137);line-height:21px;overflow-wrap:anywhere;-webkit-box-orient:vertical;-webkit-line-clamp:6}
.fc-root .fc-push-text:last-child{margin-bottom:0}
.fc-pills{display:flex;flex-wrap:wrap;gap:4px}
.fc-pills:empty{display:none}
.fc-toast{position:fixed;z-index:calc(var(--ownside-layer) + 1);right:calc(var(--fc-side) + 12px);bottom:calc(var(--fc-bottom) + 90px);display:flex;align-items:center;width:360px;max-width:calc(100% - 24px);padding:1px 0 1px 10px;border-radius:100px;background:rgb(253,218,215);color:rgb(183,34,21);font-size:12px;font-weight:500;line-height:16px}
.fc-toast span{flex:1;margin:4px 0 4px 8px}
.fc-root .fc-toast-close{width:26px;height:26px;margin:3px 4px 3px 0;border-radius:13px}
.fc-toast-close:hover{background:rgb(250,185,180)}
.fc-root[data-left] :is(.fc-launcher,.fc-push){right:auto;left:var(--fc-side)}
.fc-root[data-left] .fc-count-badge{right:auto;left:calc(var(--fc-side) + 37px)}
.fc-root[data-left] .fc-toast{right:auto;left:calc(var(--fc-side) + 12px)}
.fc-root[data-full] .fc-toast{right:12px;left:auto}
@media (max-width:340px){.fc-push{width:calc(100vw - 2*var(--fc-side))}}
@media (prefers-reduced-motion:reduce){.fc-root *{animation:none!important;transition:none!important}}
`;

/** The refreshed look that Front turns on for single accounts. */
const refreshed = `
.fc-root[data-fresh]:not([data-full]) .fc-window{border-radius:20px;box-shadow:0 0 16px 4px rgba(0,0,0,.06)}
.fc-root[data-fresh]:not([data-full],[data-wide],[data-tall]) .fc-window{width:380px;height:640px}
.fc-root[data-fresh] .fc-window{padding-bottom:16px}
.fc-root[data-fresh] .fc-header{height:64px;padding:0 25px 0 20px;background:#fff;box-shadow:none;color:rgb(92,90,98)}
.fc-root[data-fresh] .fc-header .fc-icon{margin-inline-start:16px}
.fc-root[data-fresh] .fc-header .fc-close{margin-inline-start:19px}
.fc-root[data-fresh] .fc-header .fc-back{margin-inline:0 12px}
.fc-root[data-fresh] .fc-title{margin-inline-end:-12px}
.fc-root[data-fresh] .fc-name{color:rgb(21,19,27);font-size:14px}
.fc-root[data-intro] .fc-intro{position:relative;flex:none;flex-direction:column;gap:8px;margin:20px;color:rgb(92,90,98);animation:fc-leave .5s ease-in 1s backwards}
.fc-root[data-intro] .fc-intro .fc-logo{width:44px;height:44px;margin:0 0 4px;border-radius:4px}
.fc-root[data-intro] .fc-intro .fc-name{font-size:18px;font-weight:700;line-height:20px}
.fc-root[data-intro] .fc-intro .fc-subtitle{font-size:16px;line-height:20px}
.fc-root[data-intro] .fc-header :is(.fc-logo,.fc-title){animation:fc-fade .5s ease-out 1.5s backwards}
.fc-root[data-intro] .fc-thread{animation:fc-land .6s cubic-bezier(.68,-.55,.6,.7) 1.7s backwards}
@keyframes fc-leave{from{display:flex;opacity:1;bottom:0}to{display:none;opacity:0;bottom:30px}}
@keyframes fc-land{0%{opacity:0;transform:translateY(3px)}30%{opacity:.7;transform:translateY(-3px)}}
.fc-root[data-fresh] .fc-scroll{visibility:hidden}
.fc-root[data-fresh] .fc-scroll:is(:hover,:focus-visible){visibility:visible}
.fc-root[data-fresh] .fc-inner{visibility:visible;padding:0 20px 16px}
.fc-root[data-fresh] .fc-group.fc-agent{margin-top:16px}
.fc-root[data-fresh] .fc-author{margin-inline-start:0;font-weight:600}
.fc-root[data-fresh] .fc-agent .fc-bubbles{padding-inline-start:0}
.fc-root[data-fresh] .fc-agent .fc-bubble{padding:0;border-radius:0;background:none;color:#000}
.fc-root[data-fresh] .fc-visitor .fc-bubble{border-radius:16px}
.fc-root[data-fresh] .fc-time{display:none;margin-inline-start:0}
.fc-root[data-fresh] .fc-dated .fc-time,.fc-root[data-fresh] .fc-time.fc-failed{display:block}
.fc-root[data-fresh] .fc-typing{margin-inline-start:0;padding-inline-start:0;background:none}
.fc-root[data-fresh] .fc-choices{margin-top:16px;padding-top:0}
.fc-root[data-fresh] .fc-choice{padding:7px 12px;border-color:rgb(212,214,217);font-size:14px}
.fc-root[data-fresh] .fc-row-write{gap:6px;padding:20px 20px 0}
.fc-root[data-fresh] .fc-attach-box{width:42px;opacity:1;pointer-events:auto}
.fc-root[data-fresh] .fc-attach{width:42px;height:42px;border:1px solid rgb(236,234,241);border-radius:999px}
.fc-root[data-fresh] .fc-attach svg{width:16px;height:16px}
.fc-root[data-fresh] .fc-box{padding:0;border-color:rgb(232,234,237);border-radius:16px;background:#fff}
.fc-root[data-fresh] .fc-box:hover:not(:focus-within){border-color:var(--fc-accent)}
.fc-root[data-fresh] .fc-draft{height:40px;padding:10px 12px;font-size:14px}
.fc-root[data-fresh] .fc-send{display:none;width:36px;height:40px}
.fc-root[data-fresh] .fc-writing .fc-send{display:grid}
.fc-root[data-fresh] .fc-powered{margin-top:21px;font-size:10px;line-height:12px}
.fc-root[data-fresh] .fc-powered a{font-weight:400}
.fc-root[data-fresh] .fc-ended{padding-bottom:0}
`;

export const styles =
  base + frame + thread + forms + pages + outside + refreshed;
