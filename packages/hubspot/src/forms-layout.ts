import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { FormEntry, FormGroup } from "./forms-field.js";
import { fieldView, names } from "./forms-fields.js";
import type { FieldHost } from "./forms-fields.js";
import type { FormModel } from "./forms-model.js";
import type { View, ViewChild } from "./forms-view.js";

/** A field, and the fields that its value shows. */
const entryView = (
  host: FieldHost,
  entries: FormModel["entries"],
  entry: FormEntry
): View => {
  const { dependents, field, group } = entry;
  const isSmart = group?.isSmart ?? false;
  const own = fieldView(host, entry, { isSmart });
  if (dependents.length === 0) {
    return own;
  }
  const others = dependents.flatMap((id) => {
    const child = entries.get(id);
    return child?.isShown ? [fieldView(host, child, { isSmart })] : [];
  });
  return {
    attributes: { class: "hs-dependent-field" },
    children: [own, ...others],
    key: `dependents-${field.id}`,
    tag: "div",
  };
};
const isFilled = ({ fieldIds, isPageBreak, page, richText }: FormGroup) =>
  !isPageBreak && page === 0 && (richText !== "" || fieldIds.length > 0);

/** Groups with several fields next to each other turn all groups into columns. */
export const hasColumns = (groups: readonly FormGroup[]) =>
  groups.some(({ fieldIds }) => fieldIds.length > 1);
/** The texts and fields of a form, in the order of the account. */
export const groupViews = (
  host: FieldHost,
  { entries }: FormModel,
  groups: readonly FormGroup[]
): ViewChild[] => {
  const isColumned = hasColumns(groups);
  return groups.filter(isFilled).map((group, index): ViewChild => {
    const { fieldIds, richText } = group;
    const fields = fieldIds.flatMap((id) => {
      const entry = entries.get(id);
      return entry?.isShown ? [entryView(host, entries, entry)] : [];
    });
    const text = richText !== "" && {
      attributes: { class: "hs-richtext hs-main-font-element" },
      html: richText,
      key: "text",
      tag: "div",
    };
    const key = `group-${index}`;
    if (isColumned) {
      return {
        attributes: { class: `form-columns-${fieldIds.length}` },
        children: [text, ...fields],
        key,
        tag: "fieldset",
      };
    }
    return text ? { children: [text, fields[0]], key, tag: "div" } : fields[0];
  });
};

const videoForm = 9;
interface Frame {
  action: string;
  answerName: string;
  definition: Fields;
  instanceId: string;
  isRaw: boolean;
  isRightToLeft: boolean;
  key: string;
  options: Fields;
  style: Fields;
}
/** The attributes with which pages and the server of HubSpot recognize a form. */
export const formAttributes = ({
  action,
  answerName,
  definition,
  instanceId,
  isRaw,
  isRightToLeft,
  key,
  options,
  style,
}: Frame): NonNullable<View["attributes"]> => {
  const { cssClass, formTypeNumber } = fieldsOf(definition.form);
  const { formId, formData, isCMSModuleEmbed, portalId } = options;
  const id = String(formId);
  const ownClass =
    textOf(options.cssClass) ||
    textOf(fieldsOf(formData).cssClass) ||
    textOf(cssClass) ||
    "";
  const { backgroundWidth } = style;
  return {
    // oxlint-disable-next-line unicorn/text-encoding-identifier-case -- HubSpot spells it so, and page CSS may too.
    "accept-charset": "UTF-8",
    action: `${action}/${portalId}/${id}`,
    class: names(
      `hs-form-private hsForm_${id} hs-form-${id} hs-form-${id}_${instanceId}`,
      ownClass,
      !ownClass.toLowerCase().includes("hs-form") && "hs-form",
      formTypeNumber === videoForm && "hs-video-form",
      isRightToLeft && "hs-form-rtl",
      Boolean(backgroundWidth) &&
        !isRaw &&
        !isCMSModuleEmbed &&
        "hs-custom-style"
    ),
    "data-form-id": id,
    "data-instance-id": instanceId,
    "data-portal-id": String(portalId),
    "data-test-id": `hsForm_${key}`,
    dir: isRightToLeft && "rtl",
    enctype: "multipart/form-data",
    id: `hsForm_${key}`,
    method: "POST",
    novalidate: true,
    target: answerName,
  };
};
