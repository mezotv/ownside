import type { FeedbackSettings, FeedbackTheme } from "./feedback-options.js";

const shared = {
  accentBackground: "rgba(88, 74, 192, 1)",
  accentForeground: "white",
  boxShadow: "0px 4px 24px 0px rgba(43, 34, 51, 0.12)",
  outline: "1px auto var(--accent-background)",
};
const light: FeedbackTheme = {
  ...shared,
  background: "#ffffff",
  border: "1.5px solid rgba(41, 35, 47, 0.13)",
  errorColor: "#df3338",
  foreground: "#2b2233",
  interactiveFilter: "brightness(95%)",
  successColor: "#268d75",
};
const dark: FeedbackTheme = {
  ...shared,
  background: "#29232f",
  border: "1.5px solid rgba(235, 230, 239, 0.15)",
  errorColor: "#f55459",
  foreground: "#ebe6ef",
  interactiveFilter: "brightness(150%)",
  successColor: "#2da98c",
};

const variable = (name: string) =>
  `--${name.replaceAll(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`)}`;
const declare = (theme: FeedbackTheme, chosen: Partial<FeedbackTheme>) =>
  Object.entries({ ...theme, ...chosen })
    .filter(([name]) => Object.hasOwn(theme, name))
    .map(([name, value]) => `${variable(name)}:${value};`)
    .join("");

const createStyle = (css: string, nonce: string | undefined) => {
  const style = document.createElement("style");
  style.textContent = css;
  if (nonce) {
    style.setAttribute("nonce", nonce);
  }
  return style;
};

/** Variables that pages can override with rules for the host element. */
export const createThemeStyle = ({
  colorScheme,
  styleNonce,
  themeDark,
  themeLight,
}: FeedbackSettings) => {
  const night = declare(dark, themeDark);
  const base = `--font-family:system-ui,"Helvetica Neue",Arial,sans-serif;--font-size:14px;--z-index:100000;--page-margin:16px;--inset:auto 0 0 auto;--actor-inset:var(--inset);font-family:var(--font-family);font-size:var(--font-size);`;
  const scheme =
    colorScheme === "system" ? "" : `color-scheme:only ${colorScheme};`;
  const colors = colorScheme === "dark" ? night : declare(light, themeLight);
  const automatic =
    colorScheme === "system"
      ? `@media (prefers-color-scheme:dark){:host{color-scheme:only dark;${night}}}`
      : "";
  return createStyle(
    `:host{${base}${scheme}${colors}}${automatic}`,
    styleNonce
  );
};

const paint = (color: string) => `color:${color};fill:${color};`;

const actorCss = `
.widget__actor{position:fixed;inset:var(--actor-inset);z-index:var(--z-index);margin:var(--page-margin);padding:16px;display:flex;align-items:center;gap:8px;font:600 var(--font-size)/1.14em inherit;font-family:inherit;font-size:var(--font-size);font-weight:600;line-height:1.14em;text-decoration:none;cursor:pointer;${paint("var(--actor-color,var(--foreground))")}background:var(--actor-background,var(--background));border:var(--actor-border,var(--border));border-radius:var(--actor-border-radius,1.7em/50%);box-shadow:var(--actor-box-shadow,var(--box-shadow));transform:translate(0,0) scale(1);transition:transform .2s ease-in-out}
.widget__actor:hover{background:var(--actor-hover-background,var(--background));filter:var(--interactive-filter)}
.widget__actor[aria-hidden="true"]{visibility:hidden;opacity:0;pointer-events:none;transform:translate(0,16px) scale(.98)}
.widget__actor svg{width:1.14em;height:1.14em}
@media (max-width:600px){.widget__actor span{display:none}}`;
export const createActorStyle = (nonce: string | undefined) =>
  createStyle(actorCss, nonce);

const dialogCss = `
:host{--dialog-inset:var(--inset)}
.dialog,.dialog__position,.success__position{position:fixed;z-index:var(--z-index)}
.dialog{inset:0;width:100vw;height:100vh;margin:0;padding:0;border:none;display:flex;align-items:center;justify-content:center;line-height:1.75em;${paint("var(--dialog-color,var(--foreground))")}background-color:rgba(0,0,0,.05);opacity:1;transition:opacity .2s ease-in-out}
.dialog__position{inset:var(--dialog-inset);display:flex;padding:var(--page-margin);max-height:calc(100vh - 2*var(--page-margin))}
.dialog__content{display:flex;flex-direction:column;gap:16px;width:100%;max-width:100%;max-height:100%;overflow:auto;padding:var(--dialog-padding,24px);background:var(--dialog-background,var(--background));border:var(--dialog-border,var(--border));border-radius:var(--dialog-border-radius,20px);box-shadow:var(--dialog-box-shadow,var(--box-shadow));transform:translate(0,0) scale(1);transition:transform .2s ease-in-out}
.dialog:not([open]){visibility:hidden;opacity:0;pointer-events:none}
.dialog:not([open]) .dialog__content{transform:translate(0,-16px) scale(.98)}
.dialog__header{display:flex;justify-content:space-between;gap:4px;margin:0;font-weight:var(--dialog-header-weight,600)}
.dialog__title{align-self:center;width:var(--form-width,272px)}
.brand-link{display:inline-flex;align-items:center;font-size:.75em;font-weight:500;color:inherit;opacity:.75;text-decoration:none}
.dialog__position:has(.editor){inset:var(--page-margin);padding:0}
.dialog__position:has(.editor) .dialog__title{width:auto}
@media (max-width:600px){.dialog__position{inset:var(--page-margin);padding:0}.dialog__title{width:auto}}`;

const formCss = `
.form{display:flex;flex:1 0;gap:16px;overflow:auto}
.form fieldset{margin:0;padding:0;border:none}
.form__right{display:flex;flex:0 0 auto;flex-direction:column;justify-content:space-between;gap:20px;overflow:auto;width:var(--form-width,100%)}
.dialog__position:has(.editor) .form__right{width:var(--form-width,272px)}
.form__top,.form__label{display:flex;flex-direction:column}
.form__top{gap:8px}
.form__label{gap:4px;margin:0}
.form__label__text{display:flex;align-items:center;gap:4px}
.form__label__text--required{font-size:.85em}
.form__error-container{width:0;min-width:100%;overflow-wrap:break-word;${paint("var(--error-color)")}}
.form__input{box-sizing:border-box;padding:6px 12px;background:transparent;border:var(--input-border,var(--border));border-radius:var(--input-border-radius,6px);${paint("var(--input-color,inherit)")}font-family:inherit;font-size:var(--input-font-size,inherit);font-weight:var(--input-font-weight,500);line-height:inherit}
.form__input--textarea{resize:vertical}
.form__input::placeholder{color:var(--input-placeholder-color,inherit);opacity:.65;filter:var(--interactive-filter)}
.form__input:focus-visible{outline:var(--input-focus-outline,var(--outline))}
.brand-link:focus-visible{outline:var(--outline)}`;

const buttonCss = `
.btn-group{display:grid;gap:8px}
.btn{cursor:pointer;padding:var(--button-padding,6px 16px);font-family:inherit;font-size:var(--button-font-size,inherit);line-height:inherit}
.btn[disabled]{opacity:.6;pointer-events:none}
.btn:hover,.btn:focus-visible{filter:var(--interactive-filter)}
.btn--default{${paint("var(--button-color,var(--foreground))")}background:var(--button-background,var(--background));border:var(--button-border,var(--border));border-radius:var(--button-border-radius,6px);font-weight:var(--button-font-weight,500)}
.btn--default:hover,.btn--default:focus-visible{background:var(--button-hover-background,var(--background))}
.btn--default:focus-visible{outline:var(--button-focus-outline,var(--outline))}
.btn--primary{${paint("var(--button-primary-color,var(--accent-foreground))")}background:var(--button-primary-background,var(--accent-background));border:var(--button-primary-border,var(--border));border-radius:var(--button-primary-border-radius,6px);font-weight:var(--button-primary-font-weight,500)}
.btn--primary:hover{${paint("var(--button-primary-hover-color,var(--accent-foreground))")}}
.btn--primary:hover,.btn--primary:focus-visible{background:var(--button-primary-hover-background,var(--accent-background))}
.btn--primary:focus-visible{outline:var(--button-primary-focus-outline,var(--outline))}`;

const successCss = `
.success__position{inset:var(--dialog-inset);padding:var(--page-margin)}
.success__content{display:grid;grid-auto-flow:column;align-items:center;gap:6px;padding:12px 24px;line-height:1.75em;cursor:default;${paint("var(--success-color)")}background:var(--success-background,var(--background));border:var(--success-border,var(--border));border-radius:var(--success-border-radius,1.7em/50%);box-shadow:var(--success-box-shadow,var(--box-shadow));font-weight:var(--success-font-weight,600)}
.success__icon{display:flex}`;
export const createDialogStyle = (nonce: string | undefined) =>
  createStyle(dialogCss + formCss + buttonCss + successCss, nonce);

const editorCss = `
.editor{display:flex;flex-direction:column;flex-grow:1}
.editor__image-container{position:relative;height:100%;padding:15px;justify-items:center;border-radius:var(--menu-border-radius,6px);background:repeating-linear-gradient(-45deg,transparent 0 15px,#302735 15px 16px) #1a141f}
.editor__canvas-container{position:relative;display:flex;align-items:center;justify-content:center;width:100%;height:100%}
.editor__canvas-container>*{position:absolute;object-fit:contain}
.editor__tool-container{display:flex;justify-content:center;padding-top:8px}
.editor__tool-bar{display:flex;gap:8px}
.editor__tool{display:flex;align-items:center;justify-content:center;padding:8px 12px;color:var(--button-color,var(--foreground));background:var(--button-background,var(--background));border:var(--button-border,var(--border));border-radius:var(--button-border-radius,6px)}
.editor__tool--active{color:var(--button-primary-color,var(--accent-foreground));background:var(--button-primary-background,var(--accent-background))}
.editor__rect{position:absolute;z-index:2}
.editor__rect button{position:absolute;top:-12px;right:-12px;z-index:3;padding:0;border:none;background:none;cursor:pointer;opacity:0}
.editor__rect:hover button,.editor__rect button:focus-visible{opacity:1}`;
export const createEditorStyle = (nonce: string | undefined) =>
  createStyle(editorCss, nonce);
