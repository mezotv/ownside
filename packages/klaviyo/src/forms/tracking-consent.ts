import type { Fields } from "@ownside/core/values";
import { fieldsOf, listOf, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import type { Block } from "./data.js";
import { createField, paintField } from "./fields.js";
import { nextNumber } from "./ids.js";
import { renderRich } from "./rich.js";
import { paint } from "./theme.js";

/** The box that each text belongs to. */
const layouts = {
  combined: { COMBINED: "combinedDescription" },
  separate: {
    MARKETING: "marketingDescription",
    TRACKING: "trackingDescription",
  },
  split: {
    CLICK_TRACKING: "clickTrackingDescription",
    MARKETING: "marketingDescription",
    OPEN_TRACKING: "openTrackingDescription",
  },
} as const;
const order = [
  "COMBINED",
  "MARKETING",
  "TRACKING",
  "OPEN_TRACKING",
  "CLICK_TRACKING",
];
interface Model {
  layout: keyof typeof layouts;
  /** Which kinds of email tracking the text names. */
  tracks: readonly ("click_tracking" | "open_tracking")[];
}
const opens = ["open_tracking"] as const;
const clicks = ["click_tracking"] as const;
const both = [...opens, ...clicks] as const;
const models = new Map<string, Model>([
  ["ALL_TRACKING_COMBINED_CONSENT", { layout: "combined", tracks: both }],
  ["CLICK_TRACKING_COMBINED_CONSENT", { layout: "combined", tracks: clicks }],
  ["MARKETING_AND_ALL_EMAIL_TRACKING", { layout: "separate", tracks: both }],
  ["MARKETING_AND_CLICK_TRACKING", { layout: "separate", tracks: clicks }],
  ["MARKETING_AND_OPEN_TRACKING", { layout: "separate", tracks: opens }],
  ["MARKETING_OPEN_AND_CLICK_TRACKING", { layout: "split", tracks: both }],
  ["OPEN_TRACKING_COMBINED_CONSENT", { layout: "combined", tracks: opens }],
]);

const isZero = (length: string) => /^0(?:\D|$)/u.test(length);
const isHidden = ({ hidden, style }: HTMLElement) =>
  hidden ||
  style.display === "none" ||
  ["collapse", "hidden"].includes(style.visibility) ||
  isZero(style.opacity) ||
  isZero(style.fontSize);
/** The visitor must be able to read what a box agrees to. */
const isReadable = (html: string) => {
  const { body } = new DOMParser().parseFromString(html, "text/html");
  for (const node of body.querySelectorAll<HTMLElement>("*")) {
    if (isHidden(node)) {
      node.remove();
    }
  }
  return Boolean(body.textContent?.replaceAll("\u200B", "").trim());
};

const readModel = ({ data }: Block) => {
  const { contentByModel, selectedModel } = fieldsOf(
    data.marketingTrackingConsent
  );
  const name = textOf(selectedModel) ?? "";
  const model = models.get(name);
  if (!model) {
    return;
  }
  const texts = fieldsOf(fieldsOf(contentByModel)[name]);
  const boxes = Object.entries(layouts[model.layout])
    .map(([key, text]) => ({ html: textOf(texts[text]) ?? "", key }))
    .toSorted((one, two) => order.indexOf(one.key) - order.indexOf(two.key));
  // Klaviyo draws nothing when one text is missing.
  return boxes.every(({ html }) => isReadable(html))
    ? { ...model, boxes, note: textOf(texts.disclosureText) }
    : undefined;
};

/** Let the visitor choose what emails may measure. */
export const buildTrackingConsent = (
  block: Block,
  theme: Fields,
  form: Fields
) => {
  const model = readModel(block);
  if (!model) {
    return;
  }
  const { data, styling } = block;
  const node = element("div", {
    class: `entry ${textOf(data.classname) || "klaviyo-marketing-tracking-consent"}`,
  });
  paintField(node, theme);
  const label = data.showLabel === false ? "" : (textOf(data.label) ?? "");
  const group = element("fieldset", {
    "aria-label": label.trim() ? undefined : "Consent options",
    class: "consents",
  });
  if (label.trim()) {
    group.append(element("legend", {}, renderRich(label, form)));
  }
  const id = `klaviyo_consent_${nextNumber()}`;
  const inputs = model.boxes.map(({ html, key }) => {
    const input = element("input", {
      id: `${id}_${key}`,
      type: "checkbox",
      value: key,
    });
    group.append(
      element(
        "label",
        { class: "choice" },
        input,
        element("span", {}, renderRich(html, form))
      )
    );
    return input;
  });
  if (model.note && isReadable(model.note)) {
    const note = element("div", { id }, renderRich(model.note, form));
    paint(note, { "margin-top": "8px" });
    group.setAttribute("aria-describedby", id);
    group.append(note);
  }
  paint(group, { "align-self": textOf(styling.innerAlignment) });
  node.append(group);
  return createField(block, node, inputs, () => ({
    isWellFormed: true,
    value: inputs.filter(({ checked }) => checked).map(({ value }) => value),
  }));
};

const answer = (isChosen: boolean) => ({
  consent: isChosen ? "SUBSCRIBED" : "UNSUBSCRIBED",
});
/** Turn the chosen boxes into the consent of an email address. */
export const describeTracking = (
  block: Block,
  value: Fields["key"]
): Fields | undefined => {
  const model = readModel(block);
  if (!model) {
    return;
  }
  const chosen = listOf(value);
  const has = (key: string) =>
    chosen.includes(model.layout === "combined" ? "COMBINED" : key);
  return {
    ...(has("MARKETING") && { marketing: { consent: "SUBSCRIBED" } }),
    ...Object.fromEntries(
      model.tracks.map((name) => [
        name,
        answer(has(model.layout === "split" ? name.toUpperCase() : "TRACKING")),
      ])
    ),
  };
};
