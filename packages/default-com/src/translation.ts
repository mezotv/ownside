import type { FormCatalog } from "./form-fields.js";

const marks = ["translated-ltr", "translated-rtl"];
const isMarked = ({ documentElement }: Document) =>
  marks.some((mark) => documentElement.classList.contains(mark));
/** Whether the browser translates the page, so that its labels are not original. */
export const isTranslated = ({ ownerDocument }: Element) =>
  isMarked(ownerDocument) || isMarked(document);

/** A catalog entry without the texts that a translation changes. */
export const withoutTexts = ({ fields, ...catalog }: FormCatalog) => ({
  ...catalog,
  fields: fields.map(
    ({ fieldOrder, inputType, name, options, required, type }) => ({
      fieldOrder,
      inputType,
      name,
      options: options?.map(({ value }) => ({ value })) ?? null,
      required,
      type,
    })
  ),
  formName: null,
});
