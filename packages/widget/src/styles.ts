const tokens = `
:host{all:initial;--ownside-accent:rgb(31,95,255);--ownside-on-accent:#fff;--ownside-background:#fff;--ownside-text:#16181d;--ownside-muted:#5c6370;--ownside-line:#dfe2e8;--ownside-soft:#f1f3f6;--ownside-danger:#c62828;--ownside-radius:14px;--ownside-font:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
:host([data-mode=dark]){--ownside-background:#1b1d22;--ownside-text:#f3f4f6;--ownside-muted:#a9b0bc;--ownside-line:#363a43;--ownside-soft:#282b32;--ownside-danger:#ff8a80}
@media (prefers-color-scheme:dark){:host([data-mode=system]){--ownside-background:#1b1d22;--ownside-text:#f3f4f6;--ownside-muted:#a9b0bc;--ownside-line:#363a43;--ownside-soft:#282b32;--ownside-danger:#ff8a80}}
*,*::before,*::after{box-sizing:border-box}
:host([hidden]),[hidden]{display:none!important}
button,input,textarea,select{font:inherit;color:inherit}
button{cursor:pointer}
button:disabled{cursor:not-allowed;opacity:.5}
a{color:inherit;text-decoration:underline}
:focus-visible{outline:2px solid var(--ownside-accent);outline-offset:2px}
.surface{font:14px/1.45 var(--ownside-font);color:var(--ownside-text);background:var(--ownside-background);border:1px solid var(--ownside-line);border-radius:var(--ownside-radius);box-shadow:0 12px 40px rgb(0 0 0/.18)}
.icon{display:inline-grid;place-items:center;width:36px;height:36px;padding:0;border:0;border-radius:8px;background:none;color:inherit}
.icon svg{width:20px;height:20px}
.icon:hover{background:rgb(127 127 127/.18)}
.primary{padding:8px 14px;border:0;border-radius:8px;background:var(--ownside-accent);color:var(--ownside-on-accent);font-weight:600}
.secondary{padding:7px 13px;border:1px solid var(--ownside-line);border-radius:8px;background:none}
.visually-hidden{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
`;

const chat = `
.launcher{position:fixed;z-index:var(--ownside-layer);bottom:var(--ownside-bottom,20px);right:var(--ownside-side,20px);display:grid;place-items:center;width:56px;height:56px;padding:0;border:0;border-radius:50%;background:var(--ownside-accent);color:var(--ownside-on-accent);box-shadow:0 6px 20px rgb(0 0 0/.24)}
.launcher svg{width:26px;height:26px}
.launcher.labelled{display:flex;gap:8px;width:auto;padding:0 20px;border-radius:28px;font:600 15px/1 var(--ownside-font)}
.badge{position:absolute;top:-4px;inset-inline-end:-4px;min-width:20px;height:20px;padding:0 6px;border-radius:10px;background:#d32f2f;color:#fff;font:600 12px/20px var(--ownside-font);text-align:center}
.panel{position:fixed;z-index:var(--ownside-layer);bottom:calc(var(--ownside-bottom,20px) + 70px);right:var(--ownside-side,20px);display:flex;flex-direction:column;width:min(376px,calc(100vw - 32px));height:min(640px,calc(100dvh - 120px));overflow:hidden}
:host([data-side=left]) :is(.launcher,.panel){right:auto;left:var(--ownside-side,20px)}
.panel header{display:flex;align-items:center;gap:8px;min-height:60px;padding:10px 12px 10px 16px;background:var(--ownside-accent);color:var(--ownside-on-accent)}
.heading{flex:1;min-width:0}
.heading h2{margin:0;overflow:hidden;font-size:16px;line-height:1.3;text-overflow:ellipsis;white-space:nowrap}
.heading p{margin:2px 0 0;font-size:12px;opacity:.9}
.notice{padding:8px 16px;background:var(--ownside-soft);font-size:13px}
.body{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain}
.log{display:flex;flex-direction:column;gap:10px;margin:0;padding:16px;list-style:none}
.message{display:flex;flex-direction:column;align-items:flex-start;max-width:85%}
.message.visitor{align-self:flex-end;align-items:flex-end}
.message.system{align-self:center;color:var(--ownside-muted);font-size:12px;text-align:center}
.avatar{width:24px;height:24px;border-radius:50%;object-fit:cover;vertical-align:middle}
.avatars{display:flex}
.avatars .avatar{width:32px;height:32px;border:2px solid var(--ownside-accent)}
.avatars .avatar+.avatar{margin-inline-start:-10px}
.author .avatar{margin-inline-end:6px}
.initials{display:inline-grid;place-items:center;background:var(--ownside-line);font-size:10px;font-weight:600}
.author,.meta{padding:0 4px;color:var(--ownside-muted);font-size:11px}
.bubble{max-width:100%;padding:9px 13px;border-radius:16px;background:var(--ownside-soft);overflow-wrap:anywhere}
.visitor .bubble{background:var(--ownside-accent);color:var(--ownside-on-accent)}
.system .bubble{background:none;padding:0}
.bubble p{margin:0 0 8px}.bubble p:last-child{margin:0}
.bubble img{display:block;max-width:100%;border-radius:10px}
.bubble pre{overflow:auto}
.failed .meta{color:var(--ownside-danger)}
.actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
.actions>*{padding:6px 12px;border:1px solid var(--ownside-accent);border-radius:16px;background:none;color:inherit;font-size:13px;text-decoration:none}
.typing{padding:0 20px 12px;color:var(--ownside-muted);font-size:12px}
.actions [aria-pressed=true]{background:var(--ownside-accent);color:var(--ownside-on-accent)}
.cards{display:flex;gap:8px;max-width:100%;margin-top:6px;overflow-x:auto}
.card{flex:0 0 200px;padding:10px;border:1px solid var(--ownside-line);border-radius:12px}
.card img{display:block;width:100%;border-radius:8px}
.card p{margin:4px 0}
.card .title{padding:0;border:0;background:none;font-weight:700;text-align:start}
.field{width:100%;margin-top:6px}
.field input{width:100%;padding:8px 11px;border:1px solid var(--ownside-line);border-radius:8px;background:var(--ownside-background)}
.field [role=alert]{color:var(--ownside-danger)}
.sheet{height:100%;padding:16px}
.sheet iframe{width:100%;height:100%;border:0}
.composer{display:flex;align-items:flex-end;gap:4px;padding:8px;border-top:1px solid var(--ownside-line)}
.composer textarea{flex:1;max-height:120px;min-height:38px;padding:8px;border:0;border-radius:8px;resize:none;background:none;field-sizing:content}
.conversations{margin:0;padding:8px;list-style:none}
.conversations button{display:flex;gap:10px;width:100%;padding:12px;border:0;border-radius:10px;background:none;text-align:start}
.conversations button:hover{background:var(--ownside-soft)}
.conversations strong,.conversations span{display:block}
.conversations span{color:var(--ownside-muted);font-size:13px}
.conversations small{color:var(--ownside-muted);font-size:11px}
.conversations .group{padding:8px 12px 2px;color:var(--ownside-muted);font-size:12px;font-weight:600}
.dot{flex:none;align-self:center;width:9px;height:9px;margin-inline-start:auto;border-radius:50%;background:var(--ownside-accent)}
.form{display:grid;gap:12px;padding:16px}
.form label{display:grid;gap:4px;font-weight:600}
.form input,.form select,.form textarea{width:100%;padding:9px 11px;border:1px solid var(--ownside-line);border-radius:8px;background:var(--ownside-background);font-weight:400}
.form [role=alert]{color:var(--ownside-danger)}
@media (max-width:480px){.panel{inset:0;width:100%;height:100dvh;border:0;border-radius:0}.panel~.launcher.open{display:none}}
`;

const overlays = `
dialog.modal{position:fixed;inset:0;width:min(var(--ownside-width,520px),calc(100vw - 32px));max-height:calc(100dvh - 32px);margin:auto;padding:24px;overflow:auto}
dialog.modal::backdrop{background:rgb(0 0 0/.5)}
dialog.modal.fullscreen{width:100vw;max-width:none;height:100dvh;max-height:none;border:0;border-radius:0}
.dismiss{position:absolute;top:8px;inset-inline-end:8px}
.tooltip{position:fixed;z-index:var(--ownside-layer);top:0;left:0;width:max-content;max-width:min(var(--ownside-width,320px),calc(100vw - 16px));padding:16px}
.arrow{position:absolute;width:10px;height:10px;background:inherit;border:inherit;border-width:0 1px 1px 0;transform:rotate(45deg)}
.banner{position:fixed;z-index:var(--ownside-layer);inset-inline:0;display:flex;align-items:center;gap:12px;padding:12px 52px 12px 20px;border-radius:0;border-inline:0}
.banner.top{top:0;border-top:0}.banner.bottom{bottom:0;border-bottom:0}
.banner .content{flex:1}
.banner .dismiss{top:50%;transform:translateY(-50%)}
.enter{animation:ownside-enter .16s ease-out}
@keyframes ownside-enter{from{opacity:0;translate:0 8px}}
@media (prefers-reduced-motion:reduce){.enter{animation:none}}
`;

export const baseStyles = tokens + chat + overlays;
