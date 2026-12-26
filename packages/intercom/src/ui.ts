import type { Value } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";

import { renderBlocks } from "./blocks.js";

export const button = (
  label: string,
  onSelect: () => void,
  className = "secondary",
  name?: string
) => {
  const node = element(
    "button",
    { "aria-label": name, class: className, type: "button" },
    label
  );
  node.addEventListener("click", onSelect);
  return node;
};

/** A list row that opens something. */
export const row = (
  title: string,
  detail: string | undefined,
  onSelect: () => void,
  ...extra: Child[]
) => {
  const node = element(
    "button",
    { class: "row", type: "button" },
    ...extra,
    element(
      "span",
      {},
      element("strong", {}, title),
      detail ? element("span", { class: "detail" }, detail) : null
    )
  );
  node.addEventListener("click", onSelect);
  return node;
};

export const card = (...children: Child[]) =>
  element("section", { class: "block" }, ...children);
export const heading = (text: string) => element("h3", {}, text);
export const content = (blocks: Value) => {
  const node = element("div", { class: "rich" });
  node.append(renderBlocks(blocks));
  return node;
};

export interface Choice {
  index: number;
  text: string;
}
/** Emoji buttons of which one can be chosen. */
export const reactions = (
  choices: readonly Choice[],
  selected: number | undefined,
  onSelect: (choice: Choice) => void
) => {
  const nodes = choices.map((choice) => {
    const node = button(
      choice.text,
      () => {
        for (const other of nodes) {
          other.setAttribute("aria-pressed", String(other === node));
        }
        onSelect(choice);
      },
      "emoji"
    );
    node.setAttribute("aria-pressed", String(choice.index === selected));
    return node;
  });
  return element("div", { class: "emojis", role: "group" }, ...nodes);
};

/** Styles of the views. Only fixed text goes in here. */
export const viewStyles = `
.sheet h3{margin:0 0 8px;font-size:16px}
.sheet .tabs{position:sticky;bottom:-16px;display:flex;margin:16px -16px -16px;border-top:1px solid var(--ownside-line);background:var(--ownside-background)}
.sheet .tabs button{flex:1;padding:12px 2px;border:0;background:none;color:var(--ownside-muted);font-size:12px}
.sheet .tabs .count{display:inline-block;min-width:8px;height:8px;margin-left:4px;padding:0 4px;border-radius:8px;background:#d92d20;color:#fff;font-size:10px;line-height:16px;vertical-align:middle}
.sheet .tabs .count:not(:empty){height:16px}
.sheet .tabs .count:empty{min-width:0;width:8px;padding:0}
.sheet .tabs [aria-current]{color:var(--ownside-text);font-weight:600}
.block{margin:0 0 12px;padding:12px;border:1px solid var(--ownside-line);border-radius:12px}
.row{display:flex;gap:10px;width:100%;padding:10px 4px;border:0;background:none;text-align:start}
.row:hover{background:var(--ownside-soft)}
.row strong,.row .detail{display:block}
.row .detail{color:var(--ownside-muted);font-size:13px}
.greeting{margin:0 0 16px;font-size:22px;font-weight:700}
.greeting p{margin:0}
.rich p{margin:0 0 10px}
.rich img{max-width:100%;border-radius:8px}
.emojis{display:flex;gap:6px}
.emoji{min-width:36px;height:36px;padding:0 6px;border:1px solid var(--ownside-line);border-radius:18px;background:none;font-size:18px}
.emoji[aria-pressed=true]{background:var(--ownside-soft);border-color:var(--ownside-accent)}
.search{width:100%;margin:0 0 12px;padding:9px 11px;border:1px solid var(--ownside-line);border-radius:8px;background:none}
.question{margin:0 0 16px;border:0;padding:0}
.question input:not([type=checkbox]),.question textarea,.question select{width:100%;padding:9px 11px;border:1px solid var(--ownside-line);border-radius:8px;background:none}
.question [role=alert]{color:var(--ownside-danger)}
.gifs{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.gifs button{padding:0;border:0;background:none}
.gifs img{display:block;width:100%;border-radius:8px}
.notifications{position:fixed;z-index:var(--ownside-layer);right:20px;bottom:90px;display:grid;gap:8px;width:min(320px,calc(100vw - 40px));padding:12px}
.post{max-width:100%}
.sheet iframe.article{height:70vh}
progress{width:100%;accent-color:var(--ownside-accent)}
.announcement{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:10px}
.announcement .rich p{margin:0}
[style*="--banner"]{background:var(--banner)}
.floating{margin:12px;border-radius:12px}
.inline{display:flex;gap:6px}
.inline input{min-width:0;padding:7px 9px;border:1px solid var(--ownside-line);border-radius:8px;background:var(--ownside-background);color:var(--ownside-text)}
.nudge{grid-template-columns:1fr auto;align-items:start}
.nudge .rich p{margin:0}
.cart{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 16px;border-top:1px solid var(--ownside-line)}
.message[data-kind=products]{max-width:100%}
.message[data-kind=products] .cards{flex-wrap:wrap}
.facts{margin:0 0 10px}
.facts dt{color:var(--ownside-muted);font-size:13px}
.facts dd{margin:0 0 6px}
.slides{display:flex;gap:10px;overflow-x:auto}
.slides>*{flex:0 0 min(220px,80%)}
.muted{color:var(--ownside-muted)}
.choices{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 10px}
.choices [aria-pressed=true]{border-color:var(--ownside-accent);box-shadow:inset 0 0 0 1px var(--ownside-accent)}
.gallery{display:flex;gap:8px;overflow-x:auto}
.gallery img{height:220px;max-width:100%;border-radius:8px;object-fit:cover}
.picker{max-height:240px;padding:12px;overflow:auto;border-top:1px solid var(--ownside-line)}
.option{display:flex;gap:8px;align-items:center;padding:6px 0}
.done strong{color:var(--ownside-muted);text-decoration:line-through}
.unread strong::after{content:"";display:inline-block;width:8px;height:8px;margin-inline-start:6px;border-radius:50%;background:var(--ownside-accent)}
.apps{display:grid;gap:8px;width:100%}
.app{padding:12px;border:1px solid var(--ownside-line);border-radius:12px;background:var(--ownside-background);color:var(--ownside-text)}
.app h4{margin:0 0 8px;font-size:16px}
.app>button{width:100%;margin:0 0 8px}
.app .question{margin:0 0 10px}
.app [data-align=center]{text-align:center}
.app [data-align=right]{text-align:end}
.app [data-state=failed] :is(input,textarea,select){border-color:var(--ownside-danger)}
.app [role=alert]{color:var(--ownside-danger)}
.app .round{border-radius:50%}
.app .plain{padding:0;border:0;background:none}
.app .link{padding:0;border:0;background:none;text-decoration:underline}
.row:disabled{opacity:.5;cursor:not-allowed}
.powered{color:var(--ownside-muted);font-size:11px;text-align:center}
`;
