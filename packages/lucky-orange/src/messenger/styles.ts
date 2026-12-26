/** The look of the messenger. It lives in a frame, so the page cannot change it. */
export const styles = `
*{box-sizing:border-box}
[hidden]{display:none!important}
html,body{margin:0;background:transparent;overflow:hidden;height:100%}
body{font:15px/1.45 system-ui,sans-serif;color:#22282b}
button,input,textarea{font:inherit;color:inherit}
button,.button{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:36px;padding:6px 14px;border:1px solid #d5dadd;border-radius:18px;background:#fff;cursor:pointer;text-decoration:none}
button:hover,.button:hover{filter:brightness(.96)}
button:disabled{opacity:.5;cursor:default}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
svg{width:20px;height:20px;flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.primary{background:var(--accent-fill);border-color:transparent;color:var(--on-accent)}
.icon{width:36px;padding:0;border-color:transparent;border-radius:50%;background:transparent;flex:none}
a{color:var(--accent)}
p,h2,ul{margin:0;padding:0}
ul{list-style:none}
.row{display:flex;align-items:center;gap:8px}
.about{display:flex;flex-direction:column;min-width:0;flex:1;text-align:start}
.text{white-space:pre-line;overflow-wrap:anywhere}
.avatar{display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;flex:none;border-radius:50%;overflow:hidden;background:#e4e8ea;font-size:13px;font-weight:600}
.avatar img{width:100%;height:100%;object-fit:cover}
.chip{align-self:start;padding:0 8px;border-radius:8px;background:#e4e8ea;font-size:12px}
.root{display:flex;flex-direction:column;gap:10px}
.root.launcher-screen{width:max-content;max-width:var(--most)}
.root.launcher-screen.right{align-items:flex-end}
.root.launcher-screen.left{align-items:flex-start}
.root.messenger-screen,.root.fullscreen-screen{height:100%}
.launcher{display:flex;flex-direction:column;align-items:center;gap:6px}
.launcher .open{position:relative;box-shadow:0 3px 12px rgb(0 0 0/.25);background:var(--accent-fill);color:var(--on-accent);width:58px;height:58px}
.launcher.small .open{width:auto;height:36px;border-radius:10px 10px 0 0;padding:6px 16px}
.launcher .open svg{width:28px;height:28px}
.launcher .hide{min-height:24px;padding:0 10px;font-size:12px}
.badge{position:absolute;top:-4px;right:-4px;min-width:20px;padding:0 5px;border-radius:10px;background:#c62828;color:#fff;font-size:12px;line-height:20px}
.phone .launcher .open{width:50px;height:50px}
.phone .launcher.small .open{width:auto;height:36px}
.notices{display:flex;flex-direction:column;gap:8px}
.notice,.card{border-radius:12px;background:#fff;box-shadow:0 1px 7px rgb(0 0 0/.25)}
.notice{display:flex;align-items:flex-start;width:min(320px,var(--most));margin:4px}
.notice>.open{display:flex;flex:1;align-items:flex-start;justify-content:flex-start;gap:10px;min-width:0;padding:12px;border:0;border-radius:12px;background:transparent;cursor:pointer;text-align:start}
.card{position:relative;width:min(350px,var(--most));max-height:80vh;margin:4px;overflow:auto}
.card>.close{position:absolute;top:6px;inset-inline-end:6px;z-index:1}
.card .content{display:flex;flex-direction:column;gap:16px;padding:22px 20px 16px}
.heading{display:flex;flex-direction:column;gap:6px;padding-inline-end:24px}
h2{font-size:17px}
.answers{display:flex;flex-direction:column;gap:8px}
.answers.stars,.answers.thumbs{flex-direction:row;justify-content:center}
.star[aria-pressed=true] svg{fill:#f2a900;stroke:#f2a900}
.thumb[aria-pressed=true]{background:var(--accent-fill);color:var(--on-accent)}
.choices label{display:flex;gap:8px;padding:9px 12px;border:1px solid #d5dadd;border-radius:8px;cursor:pointer}
.choices label:has(:checked){border-color:var(--accent)}
.choices input{accent-color:var(--accent)}
textarea,input:not([type=radio],[type=checkbox]){width:100%;padding:8px 10px;border:1px solid #b9c1c5;border-radius:8px;background:#fff;resize:none}
[aria-invalid=true]{border-color:#c62828!important}
small[role=alert]{color:#b71c1c}
.pages{justify-content:space-between}
.overlay{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;padding:16px;background:rgb(255 255 255/.8)}
.overlay.dark{background:rgb(30 36 38/.85)}
.lightbox{width:min(560px,100%);max-height:100%}
.cover{display:block;width:100%;max-height:260px;object-fit:cover;border-radius:8px}
.image-left .content{flex-direction:row}.image-right .content{flex-direction:row-reverse}
.image-left .cover,.image-right .cover{width:45%}
.phone .image-left .content,.phone .image-right .content{flex-direction:column}
.phone .image-left .cover,.phone .image-right .cover{width:100%}
.words{display:flex;flex:1;flex-direction:column;gap:16px}
.words .row{justify-content:flex-end}
.reversed{background:var(--accent-fill);color:var(--on-accent)}
.reversed .primary{background:#fff;color:#22282b}
.reversed button:not(.icon,.primary){background:transparent}
.window{display:flex;flex-direction:column;height:100%;overflow:hidden;border-radius:12px;background:#fff;box-shadow:0 1px 7px rgb(0 0 0/.3)}
.root.messenger-screen:not(.phone){padding:8px}
.phone .window{border-radius:0}
.window header{display:flex;align-items:center;gap:6px;padding:10px;border-bottom:1px solid #e4e8ea}
.window .who{display:flex;flex:1;align-items:center;gap:8px;min-width:0}
.body{position:relative;display:flex;flex:1;flex-direction:column;min-height:0}
.stream{flex:1;overflow:auto;padding:14px}
.messages{display:flex;flex-direction:column;gap:10px}
.message{display:flex;align-items:flex-end;gap:8px;max-width:88%}
.message.mine{align-self:flex-end}
.bubble{padding:8px 12px;border-radius:14px;background:#eef1f2;min-width:0}
.bubble img{display:block;max-width:100%;border-radius:8px}
.mine .bubble{background:var(--accent-fill);color:var(--on-accent)}
.mine .bubble a{color:inherit}
.note{align-self:center;color:#5b666b;font-size:13px;text-align:center}
.prompt{align-self:center;padding:14px;border:1px solid #e4e8ea;border-radius:12px;text-align:center}
.faces{display:flex}
.faces button{border-color:transparent;padding:4px;font-size:28px}
.explain{display:flex;align-items:flex-end;gap:4px;margin-top:8px}
.compose{position:relative;padding:8px;border-top:1px solid #e4e8ea}
.compose .row{align-items:flex-end;gap:2px}
.draft{flex:1;max-height:140px;min-height:36px;border-color:transparent;field-sizing:content}
.compose .send{color:var(--accent)}
.phone .choose-emoji{display:none}
.emoji{position:absolute;inset:auto 8px 100% 8px;max-height:180px;overflow:auto;padding:6px;border-radius:10px;background:#fff;box-shadow:0 3px 14px rgb(0 0 0/.2)}
.emoji button{width:38px;padding:0;border-color:transparent;font-size:20px}
.away{flex:1;overflow:auto;padding:18px}
.away form,.thanks{display:flex;flex-direction:column;gap:12px}
.field{display:flex;flex-direction:column;gap:3px;text-align:start}
.field label,.hours{font-size:13px;color:#4a5459}
.status{min-height:1.45em;color:#b71c1c}
.thanks{align-items:center;padding-top:40px;text-align:center}
.history{flex:1;overflow:auto}
.history .row{width:100%;padding:12px;border:0;border-bottom:1px solid #eef1f2;border-radius:0;text-align:start}
.history time{color:#5b666b;font-size:12px}
.dot{width:10px;height:10px;border-radius:50%;background:#c62828}
.new-conversation{align-self:center;margin:12px}
.upload{position:absolute;inset:auto 8px 8px;z-index:2;padding:14px;border-radius:12px;background:#fff;box-shadow:0 3px 18px rgb(0 0 0/.25)}
.powered-by{padding:5px;font-size:11px;text-align:center}
.powered-by a{color:#5b666b}
@media (prefers-reduced-motion:no-preference){.root>*{animation:appear .18s ease-out}@keyframes appear{from{opacity:0;transform:translateY(8px)}}}
`;

const luminance = (color: string) => {
  const parts = [0, 2, 4].map((start) => {
    const part = Number.parseInt(color.slice(start, start + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  const [red = 0, green = 0, blue = 0] = parts;
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};
/** The color of the account with a readable color for texts on it. */
export const accentOf = (value: string | undefined) => {
  const found = /^#?(?<color>[\da-f]{6})$/iu.exec(value ?? "")?.groups?.color;
  const color = found ?? "2a5ad8";
  return {
    accent: `#${color}`,
    text: luminance(color) > 0.3 ? "#000" : "#fff",
  };
};
