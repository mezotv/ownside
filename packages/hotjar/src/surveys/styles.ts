export const surveyStyles = `
.survey{--ownside-muted:color-mix(in srgb,var(--ownside-text) 68%,var(--ownside-background));--ownside-line:color-mix(in srgb,var(--ownside-text) 24%,var(--ownside-background));--ownside-soft:color-mix(in srgb,var(--ownside-text) 7%,var(--ownside-background));color:var(--ownside-text);font:15px/1.45 var(--ownside-font);overflow-wrap:anywhere}
.survey.popover,.survey.launched .card{position:fixed;z-index:var(--ownside-layer);display:flex;flex-direction:column;width:min(360px,calc(100vw - 32px));max-height:calc(100dvh - 40px);overflow:auto}
.survey.popover{bottom:0;border-bottom:0;border-end-start-radius:0;border-end-end-radius:0}
.survey.launched .card{bottom:88px}
.survey.launched.minimized .card,.survey.popover.minimized .content{display:none}
.survey[data-side=right].popover,[data-side=right] .card,[data-side=right] .launch{right:20px}
.survey[data-side=left].popover,[data-side=left] .card,[data-side=left] .launch{left:20px}
.launch{position:fixed;z-index:var(--ownside-layer);bottom:20px;display:grid;place-items:center;width:56px;height:56px;padding:0;border:0;border-radius:50%;background:var(--ownside-accent);color:var(--ownside-on-accent);box-shadow:0 6px 20px rgb(0 0 0/.24)}
.launch svg{width:26px;height:26px}
.survey.tab .launch{top:50%;bottom:auto;width:auto;height:auto;padding:14px 8px;border-radius:8px;font-weight:600;writing-mode:vertical-rl;transform:translateY(-50%)}
.survey.tab[data-side=right] .launch{right:0;border-start-end-radius:0;border-end-end-radius:0}
.survey.tab[data-side=left] .launch{left:0;border-start-start-radius:0;border-end-start-radius:0}
.survey.tab .card{top:50%;bottom:auto;transform:translateY(-50%)}
.survey.tab[data-side=right] .card{right:56px}
.survey.tab[data-side=left] .card{left:56px}
.bar{display:flex;gap:8px;align-items:center;width:100%;min-height:44px;padding:8px 16px;border:0;background:var(--ownside-accent);color:var(--ownside-on-accent);font-weight:600;text-align:start}
.bar span{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bar .arrow{flex:none;width:9px;height:9px;border:solid;border-width:0 2px 2px 0;transform:translateY(-2px) rotate(45deg)}
.minimized .bar .arrow{transform:translateY(2px) rotate(225deg)}
.bar svg{flex:none;width:20px;height:20px}
.backdrop{display:none}
.content{display:grid;gap:16px;padding:20px}
.inline,.page{max-width:680px}
.page{margin:auto}
.content h2{margin:0;font-size:1.1em;line-height:1.35}
.content p{margin:0}
.details,.legal,.warning{color:var(--ownside-muted);font-size:.875em}
.fields{display:grid;gap:8px}
.field{width:100%;padding:10px 12px;border:1px solid var(--ownside-line);border-radius:8px;background:var(--ownside-background)}
textarea.field{min-height:96px;resize:vertical}
.option{display:flex;gap:10px;align-items:flex-start;padding:10px 12px;border:1px solid var(--ownside-line);border-radius:8px;cursor:pointer}
.option:hover{background:var(--ownside-soft)}
.option:has(:checked){border-color:var(--ownside-accent);background:var(--ownside-soft)}
.option input{flex:none;margin:.2em 0 0;accent-color:var(--ownside-accent)}
.scale{display:flex;gap:4px}
.score{position:relative;display:grid;flex:1;place-items:center;min-height:40px;border:1px solid var(--ownside-line);border-radius:8px;cursor:pointer}
.score input{position:absolute;inset:0;margin:0;opacity:0;cursor:pointer}
.score:hover{background:var(--ownside-soft)}
.score:has(:checked){background:var(--ownside-accent);color:var(--ownside-on-accent)}
.score:has(:focus-visible){outline:2px solid var(--ownside-accent);outline-offset:2px}
.reaction .score{border:0;background:none;font-size:30px;line-height:1.4}
.reaction .score:has(:checked){background:var(--ownside-soft);color:inherit}
.reaction[data-look=smiley] .score{filter:grayscale(1)}
.reaction[data-look=smiley] .score:is(:hover,:has(:checked)){filter:none}
.reaction[data-look=star] .score{color:var(--ownside-line)}
.reaction[data-look=star] .score.lit{color:var(--ownside-accent)}
.ends{display:flex;gap:16px;justify-content:space-between;color:var(--ownside-muted);font-size:.875em}
.picture img{display:block;max-width:100%;max-height:280px;border-radius:8px}
.actions{display:flex;gap:8px;align-items:center;justify-content:flex-end}
.actions .logo{margin-inline-end:auto}
.logo{max-width:120px;max-height:36px}
[role=alert]{color:var(--ownside-danger);font-size:.875em}
@media (max-width:450px){.survey.popover,.survey.launched .card{inset:auto 0 0;width:100%;transform:none}.launched:not(.minimized) .backdrop,.backdrop:has(+.popover:not(.minimized)){position:fixed;inset:0;z-index:var(--ownside-layer);display:block;padding:0;border:0;border-radius:0;background:rgb(0 0 0/.6)}}
.invitation{display:grid;gap:14px;justify-items:start}
.invitation h2,.invitation p{margin:0}
.invitation .primary{text-decoration:none}
`;
