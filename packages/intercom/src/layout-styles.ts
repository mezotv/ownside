/** Styles for each form of the messenger. Only fixed text goes in here. */
export const layoutStyles = `
.launcher{width:48px;height:48px}
.launcher.labelled{width:auto;height:48px;border-radius:24px}
.panel{bottom:var(--ownside-bottom,20px);width:min(400px,calc(100vw - 32px));height:min(704px,calc(100dvh - 20px - var(--ownside-bottom,20px)))}
.panel:has(~.launcher:not([hidden])){bottom:calc(var(--ownside-bottom,20px) + 64px);height:min(704px,calc(100dvh - 84px - var(--ownside-bottom,20px)))}
:host([data-expanded]) .panel{width:min(688px,calc(100vw - 32px))}
:host([data-layout=inline]){display:block;height:100%}
:host([data-layout=inline]) :is(.panel,.panel:has(~.launcher)){position:relative;inset:auto;width:100%;height:100%;border:0;border-radius:0;box-shadow:none}
:host([data-layout=side_panel]) :is(.panel,.panel:has(~.launcher)){top:8px;right:8px;bottom:8px;left:auto;width:min(var(--panel-width,456px),calc(100vw - 16px));height:auto}
:host([data-layout=side_panel]) .panel:not([hidden])~.launcher{display:none}
.resizer{position:absolute;z-index:1;top:0;bottom:0;left:0;width:8px;cursor:ew-resize;touch-action:none}
.resizer:is(:hover,:focus-visible){background:var(--ownside-line)}
:host([data-layout=spotlight]) :is(.panel,.panel:has(~.launcher)){right:auto;bottom:10px;left:50%;width:min(592px,calc(100vw - 16px));height:min(571px,calc(100dvh - 20px));translate:-50% 0}
:host([data-layout=spotlight][data-stage=bar]) :is(.panel,.panel:has(~.launcher)){width:min(356px,calc(100vw - 16px))}
:host([data-stage]:not([data-stage=full])) .panel{justify-content:flex-end;border-color:transparent;background:none;box-shadow:none;pointer-events:none}
:host([data-stage]:not([data-stage=full])) .panel>:not(.footer){display:none}
:host([data-stage]:not([data-stage=full])) .footer{pointer-events:auto;overflow:hidden;border:1px solid var(--ownside-line);border-radius:var(--ownside-radius);background:var(--ownside-background);box-shadow:0 12px 40px rgb(0 0 0/.18)}
:host([data-stage]:not([data-stage=full])) .composer{border-top:0}
:host(:not([data-nudged])) .nudge{display:none}
:host([data-nudged]) .footer{width:fit-content;margin:0 auto;border-radius:16px}
:host([data-nudged]) .footer>:not(.nudge){display:none}
.nudge{min-height:30px;padding:0 14px;border:0;background:none;font-size:13px;white-space:nowrap}
.options{position:relative}
.options .menu{position:absolute;z-index:3;top:100%;right:0;min-width:210px;padding:6px;border:1px solid var(--ownside-line);border-radius:var(--ownside-radius);background:var(--ownside-background);box-shadow:0 8px 24px rgb(0 0 0/.18)}
.options .menu .row{padding:8px 10px;border:0}
.finder{display:flex;align-items:center;gap:6px;padding:8px 12px;border-bottom:1px solid var(--ownside-line)}
.finder .search{flex:1;min-width:0;margin:0}
::highlight(ownside-intercom-match){background:#ffd84d;color:#1a1a1a}
.gallery{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.gallery img{display:block;width:100%;height:auto;border-radius:8px}
.offers{display:flex;flex-wrap:wrap;gap:6px;padding:10px 12px 4px}
.offers button{border-radius:16px}
:host([data-composer=resting]) .panel{justify-content:center;background:none}
:host([data-composer=resting]) .panel>:not(.footer){display:none}
:host([data-composer=resting]) .footer{display:flex;flex-direction:column;justify-content:center;min-height:60px;border:1px solid var(--ownside-line);border-radius:var(--ownside-radius);background:var(--ownside-background)}
:host([data-composer=resting][data-ready]) .footer{min-height:139px}
:host([data-composer=resting]) .composer{border-top:0}
@media (max-width:480px){:host(:not([data-layout])) :is(.panel,.panel:has(~.launcher)),:host([data-layout=side_panel]) :is(.panel,.panel:has(~.launcher)){inset:0;width:100%;height:100dvh;border:0;border-radius:0}}
`;

/** Styles of the message field that the page puts in its own content. */
export const entryStyles = `
:host{display:block}
.entry{display:flex;flex-direction:column;justify-content:center;gap:8px;min-height:85px;border-radius:var(--ownside-radius);box-shadow:none}
.entry .composer{border-top:0}
.entry .row{padding:10px 14px}
`;
