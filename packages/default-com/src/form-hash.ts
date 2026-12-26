import type { CatalogField } from "./form-fields.js";
import { isTracking, trackingNames } from "./names.js";

const collator = new Intl.Collator("en");
const words = 2 ** 32;
const encode = (value: number) =>
  (((value % words) + words) % words).toString(32).toUpperCase();
/** Default hashes JSON text, so the order of its keys matters. */
const order = [
  "name",
  "type",
  "inputType",
  "value",
  "label",
  "placeholder",
  "required",
  "options",
];
/** Default compares forms by two short hashes of their fields. */
export const hashText = (text: string) => {
  let first = 0;
  let second = 2_166_136_261;
  for (let index = 0; index < text.length; index += 1) {
    // Default hashes UTF-16 units.
    // oxlint-disable-next-line unicorn/prefer-code-point
    const unit = text.charCodeAt(index);
    first = Math.imul(first, 31) + unit;
    // oxlint-disable-next-line no-bitwise
    second = Math.imul(second ^ unit, 16_777_619);
  }
  return encode(first) + encode(second);
};

const sorted = (fields: CatalogField[]) =>
  fields.toSorted((left, right) => collator.compare(left.name, right.name));
const structure = (fields: CatalogField[]) =>
  hashText(
    JSON.stringify(sorted(fields).map(({ name, type }) => ({ name, type })))
  );
export const contentText = (fields: CatalogField[]) =>
  JSON.stringify(
    sorted(fields).map(({ fieldOrder: _place, options, ...field }) => ({
      ...field,
      options:
        options?.toSorted((left, right) =>
          collator.compare(left.value, right.value)
        ) ?? null,
    })),
    order
  );
const content = (fields: CatalogField[]) => hashText(contentText(fields));
const withoutTracking = (fields: CatalogField[]) =>
  fields.filter(({ name }) => !isTracking(name));
const withoutLabels = (fields: CatalogField[]) =>
  fields.map((field) => ({
    ...field,
    label: null,
    options: field.options?.map(({ value }) => ({ label: "", value })) ?? null,
    placeholder: null,
  }));
const isForeign = (text: string | null) =>
  text !== null && /[^\0-\u007F]/u.test(text);

/** The hashes of a form. The prior ones include the names of campaigns. */
export interface FormPrint {
  contentHash: string;
  priorContentHash: string;
  priorStructureHash: string;
  structureHash: string;
  trackingNames: string[];
}
export const printOf = (fields: CatalogField[]): FormPrint => {
  const own = withoutTracking(fields);
  return {
    contentHash: content(own),
    priorContentHash: content(fields),
    priorStructureHash: structure(fields),
    structureHash: structure(own),
    trackingNames: trackingNames(fields.map(({ name }) => name)),
  };
};
/** Hashes that ignore labels, which translation tools can change. */
export const plainPrints = (fields: CatalogField[]) => ({
  own: content(withoutLabels(withoutTracking(fields))),
  prior: content(withoutLabels(fields)),
});
/** Whether labels contain letters outside ASCII, as most translations do. */
export const hasForeignLabels = (fields: CatalogField[]) =>
  withoutTracking(fields).some(
    ({ label, options, placeholder }) =>
      isForeign(label) ||
      isForeign(placeholder) ||
      options?.some((option) => isForeign(option.label))
  );
