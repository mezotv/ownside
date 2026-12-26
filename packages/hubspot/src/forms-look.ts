import { fieldsOf, parseFields, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

/** The layout that every form needs, whatever the page or the account adds. */
const layout = `
.hs-form-private fieldset{border:0;margin:0;max-width:500px;padding:0}
.hs-form-private fieldset::after{clear:both;content:"";display:block}
.hs-form-private fieldset .input{margin-right:8px}
.hs-form-private .form-columns-1 .hs-input:not([type=checkbox],[type=radio]){width:95%}
.hs-form-private .form-columns-2 .hs-form-field,.hs-form-private .form-columns-3 .hs-form-field{float:left;width:50%}
.hs-form-private .form-columns-3 .hs-form-field{width:33%}
.hs-form-private .hs-field-desc{width:100%}
.hs-form-private .hs-hidden{visibility:hidden}
.hs-form-private .hs-button{white-space:pre-wrap}
.hs-form-private .hs-richtext{overflow-wrap:anywhere}
.hs-form-private .hs-fieldtype-textarea{resize:vertical}
.hs-form-private .inline-list{column-gap:16px;display:grid}
.hs-form-private .inline-list-2{grid-template-columns:repeat(2,1fr)}
.hs-form-private .inline-list-3{grid-template-columns:repeat(3,1fr)}
.hs-form-private div.hs-fieldtype-intl-phone{background:none;border:0;display:flex;gap:2%;height:auto;padding:0}
.hs-form-private .hs-fieldtype-intl-phone .hs-input{margin-bottom:0}
.hs-form-private .hs-fieldtype-intl-phone select{flex:0 0 30%;width:30%}
.hs-form-private .hs-fieldtype-intl-phone input{flex:1;min-width:0;width:auto}
.hs-form-private.hs-custom-style .hs-input,.hs-form-private.hs-custom-style fieldset{max-width:100%}
.hs-form-private.hs-custom-style .hs-input:not([type=checkbox],[type=radio]){box-sizing:border-box;min-height:27px;padding:0 15px;width:100%}
.hs-form-private.hs-custom-style textarea.hs-input{padding:10px 15px}
.legal-consent-container .hs-form-field{margin-bottom:8px}
.legal-consent-container .hs-form-booleancheckbox-display{display:flex;gap:6px}
.legal-consent-container .hs-form-booleancheckbox-display p{display:inline;margin:0}
.legal-consent-container .checkbox-desc{margin:-12px 0 0 21px}
.legal-consent-container .hs-error-msgs label{color:#d13f49}
.legal-consent-container~.hs_recaptcha{margin-top:18px}
.cookie-reset-container{font-size:14px;margin-bottom:10px;text-align:end}
.cookie-reset-container a,.hs-form-private .hs-error-msgs a{cursor:pointer}
@media(max-width:400px){
.hs-form-private:not(.hs-video-form) .form-columns-2 .hs-form-field,.hs-form-private:not(.hs-video-form) .form-columns-3 .hs-form-field{float:none;width:100%}
.hs-form-private .form-columns-2 .hs-input:not([type=checkbox],[type=radio]),.hs-form-private .form-columns-3 .hs-input:not([type=checkbox],[type=radio]){width:95%}
}
`;
const calendar = `
.fn-date-picker{background:#fff;border:1px solid #bbb;color:#333;display:block;font-family:Helvetica,Arial,sans-serif;position:absolute}
.fn-date-picker.is-hidden{display:none}
.fn-date-picker .pika-lendar{margin:8px;width:240px}
.fn-date-picker .pika-title{align-items:center;display:flex;justify-content:center}
.fn-date-picker .pika-label{font-size:14px;font-weight:700;overflow:hidden;padding:5px 3px;position:relative}
.fn-date-picker .pika-select{cursor:pointer;inset:0;margin:0;opacity:0;position:absolute}
.fn-date-picker .pika-prev,.fn-date-picker .pika-next{background:none;border:0;cursor:pointer;font-size:20px;height:30px;opacity:.6;width:24px}
.fn-date-picker .pika-prev{margin-inline-end:auto;order:-1}
.fn-date-picker .pika-next{margin-inline-start:auto}
.fn-date-picker .pika-prev:hover,.fn-date-picker .pika-next:hover{opacity:1}
.fn-date-picker .pika-table{border:0;border-collapse:collapse;table-layout:fixed;width:100%}
.fn-date-picker .pika-table th{color:#767676;font-size:12px;line-height:25px;padding:0;text-align:center}
.fn-date-picker .pika-table td{padding:0}
.fn-date-picker .pika-table abbr{text-decoration:none}
.fn-date-picker .pika-day{background:#f5f5f5;border:0;color:#555;cursor:pointer;font-size:12px;line-height:15px;margin:0;padding:5px;text-align:end;width:100%}
.fn-date-picker .is-today .pika-day{color:#06c;font-weight:700}
.fn-date-picker .is-selected .pika-day{background:#06c;color:#fff;font-weight:700}
.fn-date-picker .pika-day:hover{background:#d35400;color:#fff}
`;
const own = ".hs-form-private";
/** Which settings of a style apply to which parts of a form. */
const rules: readonly [selector: string, names: Record<string, string>][] = [
  [`${own}.hs-form`, { width: "backgroundWidth" }],
  [`${own} .hs-submit>.actions`, { "text-align": "submitAlignment" }],
  [
    `${own} .hs-button`,
    {
      background: "submitColor",
      "border-color": "submitColor",
      color: "submitFontColor",
      "font-family": "fontFamily",
      "font-size": "submitSize",
      "line-height": "submitSize",
    },
  ],
  [
    `${own} legend.hs-field-desc`,
    {
      color: "helpTextColor",
      "font-family": "fontFamily",
      "font-size": "helpTextSize",
    },
  ],
  [
    `${own} .hs-form-field label:not(.hs-error-msg)`,
    {
      color: "labelTextColor",
      "font-family": "fontFamily",
      "font-size": "labelTextSize",
    },
  ],
  [
    `${own} .legal-consent-container .hs-richtext,${own} .legal-consent-container label:not(.hs-error-msg)`,
    {
      color: "legalConsentTextColor",
      "font-family": "fontFamily",
      "font-size": "legalConsentTextSize",
    },
  ],
  [
    `${own} .hs-main-font-element,${own}.hs-main-font-element`,
    { "font-family": "fontFamily" },
  ],
  [
    `${own}.submitted-message`,
    { color: "thankYouTextColor", "font-size": "thankYouTextSize" },
  ],
  [`${own} a:link,${own} a:active`, { color: "linkColor" }],
  [`${own} a:visited,${own} a:hover`, { color: "clickedLinkColor" }],
];
/** A font whose name holds a bare number needs quotes in CSS. */
const familyOf = (name: string) => {
  const plain = name.replace(/:\d+$/u, "");
  return /(?:^|[^.])\d+(?:\s|$)/u.test(plain) ? `"${plain}"` : plain;
};
// A setting must not close its rule and start others.
const isPlain = (value: string) => !/[{};<]/u.test(value);
const themeOf = (style: Fields) =>
  rules
    .map(([selector, names]) => {
      const lines = Object.entries(names).flatMap(([property, name]) => {
        const value = textOf(style[name]);
        return value && isPlain(value)
          ? `${property}:${name === "fontFamily" ? familyOf(value) : value}`
          : [];
      });
      return lines.length > 0 ? `${selector}{${lines.join(";")}}\n` : "";
    })
    .join("");

/** The colors and sizes of a form, from the account and then from the page. */
export const styleOf = (definition: Fields, more: Fields): Fields => {
  const { buttonBackgroundColor, buttonFontColor, fontColor, ...shared } =
    parseFields(textOf(definition.globalStyle)) ?? {};
  const named = {
    ...(fontColor && { labelTextColor: fontColor }),
    ...(buttonFontColor && { submitFontColor: buttonFontColor }),
    ...(buttonBackgroundColor && { submitColor: buttonBackgroundColor }),
  };
  const form = parseFields(textOf(fieldsOf(definition.form).style)) ?? {};
  const { backgroundWidth, fontFamily } = form;
  const permitted = fieldsOf(definition.scopes).customStyleAccess
    ? form
    : {
        ...(backgroundWidth && { backgroundWidth }),
        ...(fontFamily && { fontFamily }),
      };
  return { ...shared, ...named, ...permitted, ...more };
};
interface Look {
  css: string | undefined;
  cssRequired: string | undefined;
  /** The part of the class name that only this form has. */
  id: string;
  isHosted: boolean;
  isRaw: boolean;
  style: Fields;
  theme: string;
}
/** The style sheet of one form. A form in the account's own HTML gets the layout only. */
export const cssOf = ({
  css,
  cssRequired,
  id,
  isHosted,
  isRaw,
  style,
  theme,
}: Look) => {
  const scoped = (text: string) =>
    text.replaceAll(own, `.hs-form-${CSS.escape(id)}`);
  const base = cssRequired ?? scoped(`${layout}${calendar}`);
  if (isRaw) {
    return base;
  }
  return `${css ?? scoped(`${theme}${isHosted ? "" : themeOf(style)}`)}${base}`;
};
/** Fonts that visitors have already. */
const local =
  /^(?:'?(?:andale mono|book antiqua|courier new|times new roman|trebuchet ms)'?|arial|avenir|georgia|helvetica|impact|symbol|tahoma|terminal|verdana)(?:,|$)/iu;
export const isWebFont = (family: string) => !local.test(family);

/** Load a font from Google Fonts until the signal aborts. */
export const addFont = (
  owner: Document,
  family: string,
  signal: AbortSignal
) => {
  const [name = ""] = family.split(",");
  const plain = name.replaceAll(/["']/gu, "").replace(/:\d+$/u, "").trim();
  const link = owner.createElement("link");
  link.rel = "stylesheet";
  link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(plain).replaceAll("%20", "+")}:wght@400;500;700&display=swap`;
  owner.head.append(link);
  signal.addEventListener("abort", () => link.remove(), { once: true });
};
