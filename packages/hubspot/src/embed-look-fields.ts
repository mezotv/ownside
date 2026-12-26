import {
  boxOf,
  fontOf,
  glow,
  mask,
  rowGap,
  rule,
  theme,
  themed,
  wrapping,
} from "./embed-look-kit.js";

const input = (property: string) => theme("field-input", property);
/** Text areas, check boxes and radio buttons look like other controls, unless told otherwise. */
const likeInput = (part: string, property: string) =>
  theme(part, property, `field-input__${property}`);
const boxLikeInput = (part: string) => ({
  backgroundColor: likeInput(part, "background-color"),
  borderColor: likeInput(part, "border-color"),
  borderStyle: likeInput(part, "border-style"),
  borderWidth: likeInput(part, "border-width"),
  padding: likeInput(part, "padding"),
});
const written = {
  boxSizing: "border-box",
  margin: "0",
  transition: "box-shadow .2s ease",
  width: "100%",
};
const mark = (part: string, radius: string, drawing: string, size: string) => {
  const selector = `.hsfc-${part === "field-radio" ? "Radio" : "Checkbox"}Input`;
  const edge = likeInput(part, "border-color");
  return [
    rule(selector, {
      ...boxLikeInput(part),
      appearance: "none",
      borderRadius: radius,
      cursor: "pointer",
      margin: "0",
      position: "relative",
      transition: "box-shadow .2s ease",
    }),
    ...glow(selector, edge),
    rule(`${selector}:focus-visible`, { outline: `2px solid ${edge}` }),
    rule(`${selector}:checked::after`, {
      ...mask(drawing, size),
      backgroundColor: likeInput(part, "color"),
      content: '""',
      inset: "0",
      position: "absolute",
    }),
  ];
};
/** A small triangle that points down. */
const caret = {
  borderLeft: "6px solid transparent",
  borderRight: "6px solid transparent",
  borderTop: `6px solid ${input("color")}`,
};
const area = "field-textarea";
const spaced = [
  "CheckboxField",
  "CheckboxFieldGroup",
  "DateField",
  "DropdownField",
  "EmailField",
  "FileField",
  "NumberField",
  "PhoneField",
  "RadioFieldGroup",
  "TextField",
  "TextareaField",
  "URLField",
]
  .map((name) => `.hsfc-${name}>:not(:last-child)`)
  .join(",");
const groups = [".hsfc-CheckboxFieldGroup", ".hsfc-RadioFieldGroup"];
const inGroups = (rest: string) =>
  groups.map((name) => `${name}__Options${rest}`).join(",");
const flag = ".hsfc-PhoneInput__FlagAndCaret";
/** The country and the number share one box, so their inner corners are square. */
const joined = (isRightToLeft: boolean) => {
  const phone = isRightToLeft
    ? ".hsfc-PhoneInput--rtl"
    : ".hsfc-PhoneInput:not(.hsfc-PhoneInput--rtl)";
  const start = isRightToLeft ? "right" : "left";
  const end = isRightToLeft ? "left" : "right";
  return [
    rule(`${phone} ${flag}`, {
      [`border-${end}`]: `1px solid ${input("border-color")}`,
      [`border-bottom-${end}-radius`]: "0",
      [`border-top-${end}-radius`]: "0",
    }),
    rule(`${phone}>.hsfc-TextInput`, {
      [`border-${start}`]: "none",
      [`border-bottom-${start}-radius`]: "0",
      [`border-top-${start}-radius`]: "0",
      ...(isRightToLeft && { direction: "ltr", textAlign: "right" }),
    }),
  ];
};
const option = ".hsfc-DropdownOptions__List__ListItem";
const consent = ".hsfc-CommunicationConsentField__subscription-";

/** The look of the questions. */
export const fieldStyles = [
  rule(spaced, { marginBottom: theme("module", "vertical-spacing") }),
  rule(".hsfc-TextInput", {
    ...boxOf("field-input"),
    ...fontOf("field-input"),
    ...written,
    color: input("color"),
    padding: input("padding"),
  }),
  ...glow(".hsfc-TextInput", input("border-color")),
  rule(".hsfc-TextInput::placeholder", { color: input("placeholder-color") }),
  ".hsfc-TextInput--button{text-align:left}",
  ".hsfc-TextInput--rtl{direction:rtl;text-align:right}",
  rule(".hsfc-TextareaInput", {
    ...boxLikeInput(area),
    ...written,
    borderRadius: likeInput(area, "border-radius"),
    color: likeInput(area, "color"),
    fontFamily: theme(
      area,
      "font-family",
      "global__font-family",
      "field-input__font-family"
    ),
    fontSize: theme(
      area,
      "font-size",
      "global__font-size",
      "field-input__font-size"
    ),
    resize: "vertical",
  }),
  ...glow(".hsfc-TextareaInput", likeInput(area, "border-color")),
  rule(".hsfc-TextareaInput::placeholder", {
    color: likeInput(area, "placeholder-color"),
  }),
  ".hsfc-TextInput:focus-visible,.hsfc-TextareaInput:focus-visible{outline:none}",
  ...mark(
    "field-checkbox",
    "2px",
    '<path d="m2 8.5 4 4 8-9" fill="none" stroke="#000" stroke-width="3"/>',
    "80%"
  ),
  ...mark("field-radio", "50%", '<circle cx="8" cy="8" r="4"/>', "100%"),
  rule(`.hsfc-CheckboxField label,${inGroups(" label")}`, {
    alignItems: "center",
    display: "flex",
    gap: "8px",
  }),
  rule(".hsfc-CheckboxField label", { justifyContent: "center" }),
  rule(`.hsfc-CheckboxField label>input,${inGroups(" label>input")}`, {
    flexShrink: "0",
  }),
  rule(".hsfc-CheckboxField label>span", { flexGrow: "1", margin: "0" }),
  rule(inGroups(" label>span"), { margin: "0" }),
  rule(inGroups(">:not(:last-child)"), { marginBottom: "8px" }),
  rule(".hsfc-DropdownField,.hsfc-PhoneField", { position: "relative" }),
  rule(".hsfc-DropdownInput", {
    alignItems: "center",
    display: "flex",
    position: "relative",
  }),
  rule(".hsfc-DropdownInput>input", { cursor: "pointer" }),
  rule(".hsfc-DropdownInput__Caret", {
    alignItems: "center",
    bottom: "0",
    cursor: "pointer",
    display: "flex",
    justifyContent: "center",
    padding: "0 20px",
    position: "absolute",
    right: "0",
    top: "0",
  }),
  rule(".hsfc-DropdownInput__Caret--rtl", { left: "0", right: "auto" }),
  rule(".hsfc-DropdownInput__Caret:focus-visible", {
    outline: `2px solid ${input("color")}`,
  }),
  rule(".hsfc-DropdownInput__Caret>span", {
    ...caret,
    display: "inline-block",
    height: "0",
    verticalAlign: "middle",
    width: "0",
  }),
  rule(".hsfc-DropdownOptions", {
    ...boxOf("field-input"),
    ...fontOf("field-input"),
    borderRadius: theme("field-dropdown-options", "border-radius"),
    boxSizing: "border-box",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
    overflowWrap: "break-word",
    padding: "0",
    position: "absolute",
    width: "100%",
    zIndex: "10000",
  }),
  ".hsfc-DropdownOptions--rtl{direction:ltr;text-align:right}",
  ".hsfc-DropdownOptions--rtl .hsfc-DropdownOptions__Search{direction:rtl}",
  rule(".hsfc-DropdownOptions__Search", {
    flex: "0 0 auto",
    padding: input("padding"),
  }),
  rule(".hsfc-DropdownOptions__List", {
    flex: "1",
    margin: "0",
    overflowY: "auto",
    padding: "0",
  }),
  rule(option, {
    backgroundColor: input("background-color"),
    color: input("color"),
    cursor: "pointer",
    listStyle: "none",
    minHeight: "14px",
    padding: input("padding"),
    transition: "filter .1s ease",
  }),
  rule(`${option}:hover,${option}:focus,${option}--selected`, {
    filter: "brightness(90%)",
  }),
  `${option}:focus{outline:none}${option}--disabled{cursor:default}`,
  rule(".hsfc-PhoneInput", { display: "flex" }),
  rule(flag, {
    ...boxOf("field-input"),
    alignItems: "center",
    boxSizing: "content-box",
    columnGap: "5px",
    cursor: "pointer",
    display: "flex",
    justifyContent: "space-between",
    minWidth: "33px",
    padding: input("padding"),
    transition: "filter .1s ease",
  }),
  rule(`${flag}:hover`, { filter: "brightness(90%)" }),
  rule(`${flag}:focus-visible`, {
    outline: `2px solid ${input("border-color")}`,
  }),
  rule(`${flag}__Caret`, caret),
  rule(`${flag}__Flag`, { lineHeight: "1" }),
  ...joined(false),
  ...joined(true),
  rule(".hsfc-FileInput", {
    ...fontOf("field-label"),
    color: theme("field-label", "color", "global__color"),
    maxWidth: "100%",
  }),
  rule(".hsfc-FileInput:focus-visible", {
    outline: `2px solid ${input("border-color")}`,
  }),
  rule(".hsfc-FileInput::file-selector-button", {
    fontFamily: fontOf("field-input").fontFamily,
  }),
  rule(".hsfc-DateInput", { transition: "color .1s ease" }),
  rule(".hsfc-DateInput.hsfc-DateInput--placeholder", {
    color: input("placeholder-color"),
  }),
  rule(".hsfc-NativeDateInput__input", {
    background: "transparent",
    border: "none",
    borderRadius: "6px",
    color: input("color"),
    display: "block",
    font: "inherit",
    minHeight: "1.5em",
    minWidth: "0",
    textAlign: "left",
    width: "100%",
  }),
  ".hsfc-NativeDateInput__input:is(:active,:focus){outline:none}",
  ".hsfc-NativeDateInput__input::-webkit-date-and-time-value{text-align:left}",
  rule(".hsfc-DataPrivacyField>:not(:last-child)", { marginBottom: rowGap }),
  ".hsfc-DataPrivacyField p{margin:0}",
  rule(`${consent}list`, { marginInlineStart: "20px" }),
  rule(`${consent}checkbox,${consent}list-label`, { marginBlockStart: "8px" }),
  rule(".hsfc-FieldLabel", {
    ...fontOf("field-label"),
    ...wrapping,
    color: theme("field-label", "color", "global__color"),
    display: "block",
    margin: "0",
  }),
  ".hsfc-FieldLabel>span{margin:auto 0}",
  rule(".hsfc-FieldLabel__RequiredIndicator", {
    color: themed([
      "field-label-requiredindicator__color",
      "global__error-color",
      "default-erroralert__color",
    ]),
  }),
  ...["description", "footer"].map((name) =>
    rule(`.hsfc-Field${name === "footer" ? "Footer" : "Description"}`, {
      ...wrapping,
      color: theme(`field-${name}`, "color"),
      fontFamily: fontOf(`field-${name}`).fontFamily,
      fontSize: theme(`field-${name}`, "font-size"),
    })
  ),
];
