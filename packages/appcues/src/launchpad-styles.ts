/** The styles of the elements that launchpads are made of. Accounts theme them through the variables. */
export const hiddenRules = `
.visually-hidden { border: 0; clip-path: inset(50%); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
`;
const message = `
align-items: center; color: var(--flows-list-block-color); display: flex; font-size: var(--flows-list-block-font-size, 14px); font-style: normal; font-weight: 400; justify-content: center; line-height: 160%; padding: 16px; text-align: center;
`;
const titles = [1, 2, 3, 4, 5, 6]
  .map((level) => `::slotted(h${level}[slot="title"])`)
  .join(", ");
export const flowsListRules = `
.container { background: var(--flows-list-block-background, #fff); border-radius: var(--flows-list-block-radius); box-shadow: var(--flows-list-block-shadow); padding: 8px 0; width: 100%; }
.container .loading, .container .error-message, slot[name="empty-message"], ::slotted(p[slot="empty-message"]) { ${message} }
${titles} { -webkit-box-orient: vertical; -webkit-line-clamp: 2; color: var(--flows-list-block-color); display: -webkit-box; font-size: 15px; font-weight: 700; line-height: 24px; margin: 0 0 8px; max-height: 48px; max-width: calc(100% - 32px); overflow: hidden; padding: 0 16px; text-overflow: ellipsis; white-space: normal; }
li { display: block; }
li appcues-use-ref { display: inline-flex; max-width: calc(100% - 20px); }
.item-button { border-radius: var(--flows-list-block-item-radius); cursor: pointer; display: list-item; font-size: var(--flows-list-block-font-size, 14px); font-style: normal; font-weight: 400; line-height: 160%; padding: 8px 16px; transition: background-color 0.3s; }
.item-button::marker { color: var(--flows-list-block-marker-color); }
.item-button:hover, .item-button:focus-visible { background-color: var(--flows-list-block-background-hover); }
.item-button:focus-visible { outline: 2px solid currentColor; outline-offset: -2px; }
`;
export const flowsListInner =
  "ul { list-style-position: inside; list-style-type: var(--flows-list-block-list-style-type, square); margin: 0; padding: 0 4px; }";

export const checklistRules = `${hiddenRules}
.btn-wrapper { display: flex; }
.btn-wrapper button { background-color: var(--launcher-main-color, #0072d6); border: none; border-end-end-radius: 0; border-end-start-radius: 80px; border-start-end-radius: 0; border-start-start-radius: 80px; color: white; cursor: pointer; height: 52px; outline-color: #0072d6; outline-offset: 3px; outline-width: 2px; padding-block: 4px; padding-inline: 16px 8px; }
.btn-wrapper button:hover:not(:active):not([disabled]) { background-color: var(--launcher-hover-color, #4848eb) !important; }
.btn-wrapper button:active { background-color: var(--launcher-active-color, #8c8cff) !important; }
.btn-wrapper ::slotted(button) { align-items: center; border: 2px solid transparent; border-radius: 80px; display: flex; gap: 8px; height: 52px; justify-content: center; outline-offset: 4px; padding: 10px 16px; }
.btn-wrapper > .slot-wrapper { border: 2px solid white; border-radius: 80px; margin-top: -2px; width: max-content; }
.btn-wrapper > .slot-wrapper.active { margin-inline-start: -18px; }
.checklist-content { display: flex; flex-direction: column; gap: 6px; justify-content: center; line-height: 1.2; margin-inline-end: 18px; text-align: left; }
.progress-wrapper { align-items: center; border-radius: 6px; display: flex; gap: 2px; min-width: 100px; overflow: hidden; }
.progress-bar, progress { background-color: rgb(255 255 255 / 40%); flex-grow: 1; height: 4px; }
.progress-bar.completed { background-color: white; }
progress { appearance: none; border: none; }
progress::-webkit-progress-bar { background: rgb(255 255 255 / 40%); }
progress::-webkit-progress-value { background: white; }
progress::-moz-progress-bar { background: white; }
`;

/** A page fades to the side of the direction it came from, or slides over the page below it. */
export const pageRules = `
:host { align-self: start; display: flex; flex-direction: column; grid-area: 1 / 1; min-width: 0; }
:host([state="inactive"]) { display: none; }
:host([front]) { z-index: 1; }
.page { box-sizing: border-box; display: block; flex-grow: 1; width: 100%; }
.page:is(.slide-in-bottom, .slide-out-bottom, .sheet-under) { display: flex; flex-direction: column; }
.page:is(.slide-in-bottom, .slide-out-bottom, .sheet-under) ::slotted(:last-child) { flex-grow: 1; }
.fade-in-right { --from: 24px; animation: arrive 200ms cubic-bezier(0.2, 0, 0, 1) both; will-change: transform, opacity; }
.fade-in-left { --from: -24px; animation: arrive 200ms cubic-bezier(0.2, 0, 0, 1) both; will-change: transform, opacity; }
.fade-under { animation: vanish 200ms linear forwards; will-change: transform, opacity; }
.slide-in-bottom { animation: rise 0.4s cubic-bezier(0.15, 1.03, 0.8, 1.03) forwards; will-change: transform; }
.slide-out-bottom { animation: sink 0.4s cubic-bezier(0.7, 0, 0.57, 0.55) forwards; will-change: transform; }
@keyframes arrive { from { opacity: 0; transform: translateX(var(--from)); } to { opacity: 1; transform: translateX(0); } }
@keyframes vanish { 0%, 60% { opacity: 1; } 100% { opacity: 0; } }
@keyframes rise { 0% { opacity: 0; transform: translateY(80%); } 20% { opacity: 0; } 100% { opacity: 1; transform: translateY(0); } }
@keyframes sink { 0% { opacity: 1; transform: translateY(0); } 80% { opacity: 1; } 100% { opacity: 0; transform: translateY(80%); } }
@media (prefers-reduced-motion: reduce) { .page { animation: none !important; } }
`;
export const stackRules = `
:host { display: block; }
.pages { display: grid; isolation: isolate; overflow-x: clip; }
:host([transitioning]) .pages { overflow: clip; }
:host([transitioning="sheet"][resizing]) ::slotted(appcues-page) { align-self: stretch; }
`;

const swing = "0.3s cubic-bezier(0.3, 0.4, 0.3, 0.8) forwards";
export const searchHeaderRules = `
:host { display: flex; width: 100%; }
.container { align-items: center; display: flex; height: 40px; justify-content: space-between; position: relative; width: 100%; }
svg { height: 16px; }
button { align-items: center; background: transparent; border: none; color: inherit; cursor: pointer; display: flex; justify-content: center; padding: 12px; }
.content-container { align-items: center; display: flex; height: 40px; justify-content: space-between; width: 100%; }
.content { text-wrap: nowrap; }
.search-container { align-items: center; display: none; left: -12px; opacity: 0; position: absolute; width: calc(100% + 12px); }
.search-form { display: flex; flex: 1; justify-content: flex-end; margin-bottom: 0; }
input { border: none; border-end-end-radius: 0; border-end-start-radius: 8px; border-start-end-radius: 0; border-start-start-radius: 8px; box-sizing: border-box; height: 40px; padding: 8px 12px 8px 16px; width: 0; }
.search-button { background: white; border-end-end-radius: 8px; border-end-start-radius: 0; border-start-end-radius: 8px; border-start-start-radius: 0; color: black; padding: 0 12px; }
.search-button svg { width: 16px; }
.search-container.show { animation: appear ${swing}; display: flex; }
.search-container.hide { animation: disappear ${swing}; }
.search-container.show input { animation: widen ${swing}; width: 100%; }
.search-container.hide input { animation: narrow ${swing}; width: 0; }
.content-container.show { animation: appear ${swing}; }
.content-container.show .content { animation: enter ${swing}; }
.content-container.hide { animation: disappear ${swing}; }
.content-container.hide .content { animation: leave ${swing}; }
@keyframes appear { from { display: none; opacity: 0; } to { display: flex; opacity: 1; } }
@keyframes disappear { from { display: flex; opacity: 1; } to { display: none; opacity: 0; } }
@keyframes widen { from { width: 0%; } to { width: 100%; } }
@keyframes narrow { from { width: 100%; } to { width: 0%; } }
@keyframes enter { from { transform: translateX(120px); } to { transform: translateX(0); } }
@keyframes leave { from { transform: translateX(0); } to { transform: translateX(120px); } }
`;

const lines = (count: number) =>
  `-webkit-box-orient: vertical; -webkit-line-clamp: ${count}; display: -webkit-box; overflow: hidden; text-overflow: ellipsis;`;
export const searchResultsRules = `
:host { display: block; height: 100%; }
* { box-sizing: border-box; margin: 0; padding: 0; }
.root-wrapper { background-color: var(--search-results-block-background-color); box-shadow: var(--search-results-block-shadow); color: var(--search-results-block-color); height: 100%; }
.root-wrapper[loading="true"] { overflow: hidden; }
.content-wrapper { background: var(--search-results-block-content-wrapper-background-color); min-height: 100%; padding: 16px; }
.content-wrapper .root-wrapper { border-radius: var(--search-results-block-radius); height: auto; }
.alert-wrapper { align-items: center; display: flex; flex-direction: column; gap: 16px; justify-content: center; padding: 16px; text-align: center; }
.article-list { display: flex; flex-direction: column; font-style: normal; gap: 4px; list-style: none; }
.article-list a { color: currentColor; display: flex; flex-direction: column; gap: 8px; padding: 8px 16px; text-decoration: none; }
.article-list a[loading="false"]:hover, .pagination-btn:hover { background: var(--search-results-block-background-color-hover); }
.article-list a[loading="false"]:focus, .pagination-btn:focus { background: var(--search-results-block-background-color-active); outline: 2px solid var(--search-results-block-outline-color); }
.article-title-wrapper { align-items: center; display: flex; font-size: 14px; font-weight: bold; gap: 8px; justify-content: space-between; line-height: 160%; }
.article-title-wrapper p { ${lines(2)} }
.article-title-wrapper svg { height: 12px; min-height: 12px; min-width: 12px; width: 12px; }
.article-title-wrapper.loading { width: 70%; }
.article-description { ${lines(3)} font-size: 13px; font-weight: normal; line-height: 160%; }
.article-description.loading { height: 50px; }
.loading { animation: shimmer 3s ease infinite reverse; background: linear-gradient(135deg, rgb(211 223 232 / 50%) 30%, rgb(168 182 193 / 60%) 45%, rgb(211 223 232 / 60%) 60%); background-size: 1200% 1200%; color: transparent; opacity: 0.5; }
@keyframes shimmer { from { background-position: 0% 92%; } to { background-position: 100% 9%; } }
.pagination-btn { align-items: center; background: transparent; border: none; border-bottom-left-radius: var(--search-results-block-radius); border-bottom-right-radius: var(--search-results-block-radius); border-top: 1px solid rgb(66 86 120 / 10%); cursor: pointer; display: flex; font-size: 14px; font-weight: 500; justify-content: center; line-height: 24px; padding: 8px 16px; position: relative; top: 1px; width: 100%; }
${hiddenRules}`;
