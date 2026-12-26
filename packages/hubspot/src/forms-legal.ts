import type { FormEntry } from "./forms-field.js";
import { fieldView } from "./forms-fields.js";
import type { FieldHost } from "./forms-fields.js";
import type { FormModel } from "./forms-model.js";
import type { View, ViewChild } from "./forms-view.js";

const richText = (html: string, key: string): ViewChild =>
  html !== "" && {
    attributes: { class: "hs-richtext" },
    html,
    key,
    tag: "div",
  };
const boxView = (host: FieldHost, entry: FormEntry): View => ({
  children: [
    {
      attributes: { class: "hs-dependent-field" },
      children: [fieldView(host, entry, { description: "" })],
      tag: "div",
    },
    {
      attributes: {
        class: "hs-field-desc checkbox-desc",
        style: `display: ${entry.field.description ? "block" : "none"};`,
      },
      html: entry.field.description ?? "",
      tag: "legend",
    },
  ],
  key: entry.field.id,
  tag: "div",
});

/** The texts and boxes with which an account asks for permission. */
export const legalView = (
  host: FieldHost,
  { entries, legal }: FormModel,
  hasColumns: boolean
): ViewChild => {
  if (!legal) {
    return false;
  }
  const { boxes, consentText, isLegitimate, policyText, processingText } =
    legal;
  const processing = entries.get(legal.processingBox ?? "");
  const policy = richText(policyText, "policy");
  const processingView = richText(processingText, "processing");
  const parts: ViewChild[] = isLegitimate
    ? [policy]
    : [
        richText(consentText, "consent"),
        ...boxes.flatMap((id) => {
          const entry = entries.get(id);
          return entry ? [boxView(host, entry)] : [];
        }),
        ...(processing
          ? [processingView, boxView(host, processing), policy]
          : [policy, processingView]),
      ];
  const container: View = {
    attributes: { class: "legal-consent-container" },
    children: parts,
    key: "legal",
    tag: "div",
  };
  return hasColumns
    ? {
        attributes: { class: "form-columns-1" },
        children: [container],
        key: "legal",
        tag: "fieldset",
      }
    : container;
};
