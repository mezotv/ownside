import { fieldsOf, isPresent, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { wholeNumberOf } from "./embed-numbers.js";

const corners = ["TopLeft", "TopRight", "BottomRight", "BottomLeft"] as const;
const sides = ["Top", "Right", "Bottom", "Left"] as const;

/** Four values for one property. All of them must be there. */
const together = (values: readonly Value[]) =>
  values.every(isPresent) ? values.map(String).join(" ") : undefined;
const cornersOf = (style: Fields) =>
  together(corners.map((corner) => style[`border${corner}Radius`]));
const widthsOf = (style: Fields) =>
  together(sides.map((side) => style[`border${side}Width`]));
const paddingOf = (style: Fields) =>
  together(sides.map((side) => style[`padding${side}`]));

const channels = (color: string) => {
  const [, digits = ""] =
    /^#(?<digits>[\da-f]{3}|[\da-f]{6})$/iu.exec(color) ?? [];
  if (digits) {
    const size = digits.length / 3;
    return [0, 1, 2].map((index) =>
      Number.parseInt(
        digits
          .slice(index * size, (index + 1) * size)
          .padStart(2, digits.charAt(index)),
        16
      )
    );
  }
  const parts =
    /^rgba?\((?<red>\d+),\s*(?<green>\d+),\s*(?<blue>\d+)(?:,\s*(?<alpha>[\d.]+))?\)/u.exec(
      color
    );
  return parts?.slice(1).filter(isPresent).map(Number);
};
const lighter = (color: string | undefined, factor: number) => {
  const [red, green, blue, alpha] = (color && channels(color)) || [];
  if (red === undefined || green === undefined || blue === undefined) {
    return color;
  }
  const tint = [red, green, blue]
    .map((channel) => Math.min(255, Math.round(channel * factor)))
    .join(", ");
  return alpha === undefined ? `rgb(${tint})` : `rgba(${tint}, ${alpha})`;
};
const seeThrough = (color: string | undefined, alpha: number) => {
  const tint = color && channels(color);
  return tint ? `rgba(${tint.slice(0, 3).join(", ")}, ${alpha})` : color;
};
/** The corner inside of a border. */
const innerCorner = (width: Value, radius: Value) => {
  if (!radius) {
    return;
  }
  const [unit = ""] = /[a-z]+/u.exec(String(radius)) ?? [];
  const size = wholeNumberOf(String(radius));
  const less = wholeNumberOf(String(width || 0));
  return `${Math.max(size - less, 0)}${unit}`;
};
const mostRounded = 20;
const listCorners = (style: Fields) => {
  const values = corners.map((corner) => style[`border${corner}Radius`]);
  return values.every(isPresent)
    ? values
        .map((value) => {
          const size = wholeNumberOf(String(value));
          return `${Math.max(Math.min(size, mostRounded), 0)}px`;
        })
        .join(" ")
    : undefined;
};
const fontOf = ({ color, fontFamily, fontSize }: Fields) => ({
  color,
  "font-family": fontFamily,
  "font-size": fontSize,
});
const inputOf = (style: Fields, placeholder: Fields) => ({
  "background-color": style.backgroundColor,
  "border-color": style.borderColor,
  "border-radius": cornersOf(style),
  "border-style": style.borderStyle,
  "border-width": widthsOf(style),
  color: style.color,
  "font-family": style.fontFamily,
  padding: paddingOf(style),
  "placeholder-color": placeholder.color,
});
const markOf = (style: Fields) => ({
  "background-color": style.backgroundColor,
  "border-color": style.borderColor,
  "border-style": style.borderStyle,
  "border-width": widthsOf(style),
  color: style.color,
});
const partsOf = (style: Fields) => {
  const background = fieldsOf(style.background);
  const button = fieldsOf(style.button);
  const { description, error, input, label, placeholder } = fieldsOf(
    style.inputField
  );
  const { progressLine, text, trackLine } = fieldsOf(style.progressBar);
  const line = fieldsOf(progressLine);
  const heading = fieldsOf(style.heading);
  const controls = fieldsOf(input);
  const { buttons, buttonsSingle } = fieldsOf(style.navigationStyle);
  const { fontSize: _, ...note } = fieldsOf(description);
  const { color: __, ...info } = fieldsOf(error);
  const tint = textOf(button.backgroundColor);
  return {
    background: {
      "background-color": background.backgroundColor,
      "background-image": background.backgroundImage,
      "background-position": together([
        background.backgroundPositionX,
        background.backgroundPositionY,
      ]),
      "background-repeat": background.backgroundRepeat,
      "background-size": background.backgroundSize,
      "border-color": background.borderColor,
      // HubSpot swaps the lower corners here.
      "border-radius": together([
        background.borderTopLeftRadius,
        background.borderTopRightRadius,
        background.borderBottomLeftRadius,
        background.borderBottomRightRadius,
      ]),
      "border-style": background.borderStyle,
      "border-width": widthsOf(background),
    },
    "background-banner": Object.fromEntries(
      corners.map((corner) => {
        const [side = ""] = /^(?:Top|Bottom)/u.exec(corner) ?? [];
        const name = corner.replace(/(?!^)(?=[A-Z])/u, "-").toLowerCase();
        return [
          `border-${name}-radius`,
          innerCorner(
            background[`border${side}Width`],
            background[`border${corner}Radius`]
          ),
        ];
      })
    ),
    button: {
      ...fontOf(button),
      "background-color": button.backgroundColor,
      "background-image": button.backgroundImage,
      "border-color": button.borderColor,
      "border-radius": cornersOf(button),
      "border-style": button.borderStyle,
      "border-width": together(
        sides.map((side) => button[`borderWidth${side}`])
      ),
      "box-shadow": button.boxShadow,
      "font-weight": button.fontWeight,
      padding: paddingOf(button),
    },
    "button--hover": { "background-color": lighter(tint, 1.1) },
    erroralert: fontOf(fieldsOf(error)),
    "field-checkbox": markOf(controls),
    "field-description": fontOf(note),
    "field-dropdown-options": { "border-radius": listCorners(controls) },
    "field-input": inputOf(controls, fieldsOf(placeholder)),
    "field-label": fontOf(fieldsOf(label)),
    "field-radio": markOf(controls),
    "field-textarea": inputOf(controls, fieldsOf(placeholder)),
    heading: {
      color: heading.color,
      "font-family": heading.fontFamily,
      "text-shadow": heading.textShadow,
    },
    infoalert: fontOf(info),
    "navigationrow-buttons": {
      "justify-content": fieldsOf(buttons).justifyContent,
    },
    "navigationrow-buttons-single": {
      "justify-content": fieldsOf(buttonsSingle).justifyContent,
    },
    "progressbar-progressLine": {
      "background-color": line.backgroundColor,
      "background-image": line.backgroundImage,
      "border-color": line.borderColor,
      "border-style": line.borderStyle,
      "border-width": widthsOf(line),
    },
    "progressbar-text": fontOf(fieldsOf(text)),
    "progressbar-trackLine": {
      "background-color": fieldsOf(trackLine).backgroundColor,
    },
    richtext: fontOf(fieldsOf(style.richText)),
  };
};
/** Set the look that an account chose for one form, in the document of the form. */
export const applyTheme = (
  owner: Document,
  instanceId: string,
  style: Fields
) => {
  const sheet = owner.createElement("style");
  const namespace = `[id="${instanceId}-r"][data-hsfc-id="Renderer"]`;
  sheet.dataset.hsfStyleNamespace = namespace;
  const { style: declared } = owner.createElement("i");
  const set = (name: string, value: Value) => {
    const text = String(value ?? "").trim();
    if (text) {
      declared.setProperty(name, text);
    }
  };
  for (const [part, rules] of Object.entries(partsOf(style))) {
    for (const [name, value] of Object.entries(rules)) {
      set(`--hsf-default-${part}__${name}`, value);
    }
  }
  set(
    "--hsf-datepicker__day--hover__background-color",
    seeThrough(textOf(fieldsOf(style.button).backgroundColor), 0.3)
  );
  // The browser wrote these rules, so no value can end them early.
  sheet.textContent = `${namespace}{${declared.cssText}}`;
  owner.head.append(sheet);
};
const weights = /(?<weight>400|500|700)/u;
/** Load the fonts that an account chose, from HubSpot's own copies. */
export const applyFonts = (
  owner: Document,
  formId: string,
  fonts: readonly Fields[]
) => {
  if (fonts.length === 0) {
    return;
  }
  const sheet = owner.createElement("style");
  sheet.dataset.hsFormFontResource = `${fonts.map(({ fontFamily }) => String(fontFamily)).join(",")}-${formId}`;
  sheet.textContent = fonts
    .flatMap(({ fontFamily, woffUrls }) =>
      listOf(woffUrls).map((value) => {
        const file = String(value);
        const url = file.startsWith("http")
          ? file
          : `https://${file.replace(/^\/\//u, "")}`;
        return `@font-face{font-family:${CSS.escape(String(fontFamily))};font-style:normal;font-weight:${weights.exec(file)?.groups?.weight ?? "400"};font-stretch:100%;font-display:swap;src:url("${URL.canParse(url) ? new URL(url).href : ""}") format("woff2")}`;
      })
    )
    .join("\n");
  owner.head.append(sheet);
};
