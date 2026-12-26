import { fontOf, rule, theme, themed } from "./embed-look-kit.js";

const accent = theme("button", "background-color");
const { fontFamily } = fontOf("field-input");
const part = ".hsfc-DatePickerField";
const ink = "#141414";
const centered = {
  alignItems: "center",
  display: "flex",
  justifyContent: "center",
};
const bare = {
  appearance: "none",
  background: "none",
  border: "none",
  color: "inherit",
  cursor: "pointer",
  font: "inherit",
  margin: "0",
  padding: "0",
};

/** The look of the calendar from which visitors choose a date. */
export const calendarStyles = [
  rule(part, {
    backgroundColor: themed(["default-datepicker__background-color"]),
    borderRadius: themed(["default-datepicker__border-radius"]),
    boxShadow: "0 8px 16px rgba(0,0,0,.06)",
    marginTop: "4px",
    padding: "8px",
    zIndex: "9999",
  }),
  ".rdp-root{position:relative}.rdp-root,.rdp-root *{box-sizing:border-box}",
  rule(`${part}__months`, {
    display: "flex",
    flexDirection: "row",
    gap: "16px",
    position: "relative",
  }),
  rule(`${part}__month`, {
    display: "flex",
    flexDirection: "column",
    gap: "4px",
    inlineSize: "100%",
  }),
  rule(`${part}__nav`, {
    alignItems: "center",
    display: "flex",
    inlineSize: "100%",
    insetBlockStart: "0",
    insetInline: "0",
    justifyContent: "space-between",
    position: "absolute",
  }),
  rule(`${part}__nav-button`, {
    ...bare,
    ...centered,
    blockSize: "36px",
    display: "inline-flex",
    inlineSize: "36px",
  }),
  rule(`${part}__nav-button>svg,${part}__caption-label>svg`, { fill: accent }),
  ".rdp-chevron{display:inline-block}",
  rule(`${part}__month-caption`, {
    ...centered,
    blockSize: "40px",
    inlineSize: "100%",
    paddingInline: "36px",
  }),
  rule(`${part}__caption-label`, {
    alignItems: "center",
    color: ink,
    display: "inline-flex",
    fontFamily,
    fontSize: "14px",
    fontWeight: "500",
    gap: "4px",
    lineHeight: "20px",
  }),
  rule(`${part}__dropdowns`, {
    ...centered,
    blockSize: "40px",
    gap: "8px",
    inlineSize: "100%",
  }),
  rule(`${part}__dropdown-root`, {
    alignItems: "center",
    display: "inline-flex",
    gap: "8px",
    position: "relative",
  }),
  // The list of the browser lies above its label, which visitors see instead.
  rule(`${part}__dropdown`, {
    appearance: "none",
    borderStyle: "none",
    borderWidth: "0",
    inlineSize: "100%",
    insetBlock: "0",
    insetInlineStart: "0",
    margin: "0",
    opacity: "0",
    padding: "0",
    position: "absolute",
  }),
  rule(`${part}__month-grid`, {
    borderSpacing: "4px",
    inlineSize: "100%",
    marginBlock: "0",
  }),
  rule(`${part}__weekday,${part}__day`, { fontFamily, lineHeight: "20px" }),
  rule(`${part}__weekday`, {
    color: ink,
    fontSize: "14px",
    fontWeight: "400",
  }),
  rule(`${part}__day`, {
    blockSize: "40px",
    borderRadius: "50%",
    color: theme("field-input", "color"),
    inlineSize: "40px",
    padding: "0",
    textAlign: "center",
  }),
  rule(".rdp-day_button", {
    ...bare,
    ...centered,
    appearance: "auto",
    border: "2px solid transparent",
    borderRadius: "100%",
    height: "42px",
    width: "42px",
  }),
  ".rdp-day_button:disabled{cursor:revert}",
  rule(`${part}__day>button:hover`, {
    backgroundColor: themed(["datepicker__day--hover__background-color"]),
    borderRadius: "50%",
  }),
  rule(`${part}__day--today`, {
    border: `1px solid ${accent}`,
    color: accent,
    fontWeight: "600",
  }),
  rule(`${part}__day--selected`, {
    backgroundColor: accent,
    borderRadius: "50%",
    color: "#fff",
  }),
  `.rdp-disabled:not(.rdp-selected),${part}__day--outside{opacity:.5}`,
  ".rdp-hidden{visibility:hidden}",
];
