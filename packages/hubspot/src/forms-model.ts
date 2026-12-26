import {
  fieldsOf,
  isText,
  listOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import {
  decodeText,
  fieldId,
  flagOf,
  isBlank,
  metaOf,
  readField,
  untouched,
} from "./forms-field.js";
import type {
  FormEntry,
  FormField,
  FormGroup,
  FormValue,
} from "./forms-field.js";
import { matchesFilter } from "./forms-filter.js";

/** Consent texts and boxes that the account added below its fields. */
export interface FormLegal {
  boxes: string[];
  consentText: string;
  isLegitimate: boolean;
  policyText: string;
  processingBox?: string;
  processingText: string;
}
export interface FormModel {
  /** The country of phone numbers. Without it, visitors do not choose one. */
  countryCode?: string;
  entries: Map<string, FormEntry>;
  groups: FormGroup[];
  /** The address of the page names the visitor. */
  hasEmail: boolean;
  hasPages: boolean;
  legal?: FormLegal | undefined;
  metaData: Map<string, string>;
}
interface Known {
  ids: ReadonlySet<string>;
  query: ReadonlyMap<string, string>;
  values: Fields;
}

const processing = "LEGAL_CONSENT.processing";
const phoneCountry = "hs_calculated_phone_number_country_code";

const defaultOf = (field: FormField): FormValue => {
  const { defaultValue, fieldType, metaData, selected } = field;
  const [first] = selected;
  if (metaData.has("ratingType")) {
    return first ?? defaultValue;
  }
  if (fieldType === "checkbox") {
    return selected;
  }
  if (fieldType === "booleancheckbox") {
    return flagOf(first) ?? first ?? "";
  }
  return ["payment_link_radio", "radio", "select"].includes(fieldType)
    ? (first ?? "")
    : defaultValue;
};
/** Choose the options that a known value or an address names. */
const choose = ({ choices, fieldType }: FormField, value: Value): FormValue => {
  const text = String(value);
  if (fieldType === "booleancheckbox") {
    return flagOf(text) ?? "";
  }
  const named = fieldType === "checkbox" ? text.split(";") : [text];
  const names = new Set(named.map((name) => decodeText(name.trim())));
  const chosen = choices
    .filter(
      ({ label, value: own }) => names.has(decodeText(label)) || names.has(own)
    )
    .map((choice) => choice.value);
  return fieldType === "checkbox" ? chosen : (chosen[0] ?? "");
};
const dayOf = (value: Value) => {
  const text = String(value);
  if (/^\d{4}-\d\d-\d\d$/u.test(text)) {
    return text;
  }
  const date = new Date(Number(text));
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
};
const startValue = (field: FormField, { query, values }: Known): FormValue => {
  const ownDefault = defaultOf(field);
  const asked = query.get(field.name);
  // The account set this value on purpose, so what it knows does not replace it.
  const isFixed = field.hidden && !isBlank(ownDefault);
  const value = isFixed || !isBlank(asked) ? asked : values[field.id];
  if (isBlank(value)) {
    return ownDefault;
  }
  if (field.type === "date" || field.type === "datetime") {
    return dayOf(value);
  }
  if (field.type === "enumeration" || field.type === "bool") {
    return choose(field, value);
  }
  return field.fieldType === "file" ? null : String(value);
};
const createEntry = (field: FormField, known: Known): FormEntry => ({
  dependents: [],
  errors: [],
  field,
  infos: [],
  isKnown: known.ids.has(field.id),
  isShown: true,
  touch: untouched,
  value: startValue(field, known),
});

/** Show and hide the fields that depend on a field. */
export const updateDependents = (
  entries: ReadonlyMap<string, FormEntry>,
  { dependents, field, value }: FormEntry
) => {
  for (const id of dependents) {
    const entry = entries.get(id);
    if (entry) {
      entry.isShown = matchesFilter(field, value, entry.filter);
    }
  }
};
const readLegal = (
  metaData: ReadonlyMap<string, string>,
  add: (raw: Fields) => string
): FormLegal | undefined => {
  const raw = parseFields(metaData.get("legalConsentOptions"));
  if (!raw?.processingConsentType) {
    return undefined;
  }
  const isLegitimate = raw.isLegitimateInterest === true;
  const box = {
    fieldType: "booleancheckbox",
    type: "enumeration",
  };
  return {
    boxes: isLegitimate
      ? []
      : listOf(raw.communicationConsentCheckboxes).map((item) => {
          const { communicationTypeId, label, required } = fieldsOf(item);
          return add({
            ...box,
            label,
            name: `LEGAL_CONSENT.subscription_type_${String(communicationTypeId ?? "")}`,
            required,
          });
        }),
    consentText: textOf(raw.communicationConsentText) ?? "",
    isLegitimate,
    policyText: textOf(raw.privacyPolicyText) ?? "",
    processingText: textOf(raw.processingConsentText) ?? "",
    ...(!isLegitimate &&
      raw.processingConsentType === "REQUIRED_CHECKBOX" && {
        processingBox: add({
          ...box,
          footer: raw.processingConsentFooterText,
          label: raw.processingConsentCheckboxLabel,
          name: processing,
          required: true,
        }),
      }),
  };
};

/** Groups of known fields give way to others, once per group that they replace. */
const smartGroups = () => {
  let waiting = 0;
  return (isSmart: boolean, isDefault: boolean, isKnown: boolean) => {
    if (!isSmart) {
      return isDefault;
    }
    if (isKnown) {
      waiting += isDefault ? 1 : 0;
      return false;
    }
    if (isDefault || waiting === 0) {
      return isDefault;
    }
    waiting -= 1;
    return true;
  };
};

/** Turn an account's description of a form into the fields that a visitor sees. */
export const buildModel = (
  definition: Fields,
  properties: Fields,
  query: ReadonlyMap<string, string>
): FormModel => {
  const form = fieldsOf(definition.form);
  const metaData = metaOf(form.metaData);
  const known: Known = {
    ids: new Set([
      ...Object.keys(properties),
      ...listOf(definition.knownSmartFields).filter(isText),
    ]),
    query,
    values: properties,
  };
  const entries = new Map<string, FormEntry>();
  const groups: FormGroup[] = [];
  const isShown = smartGroups();
  let page = 0;
  for (const item of listOf(form.formFieldGroups)) {
    const raw = fieldsOf(item);
    const fields = listOf(raw.fields).map(fieldsOf);
    const isSmart = raw.isSmartGroup === true;
    const fieldIds = fields.map(fieldId);
    const isPageBreak = raw.isPageBreak === true;
    page += isPageBreak ? 1 : 0;
    const group: FormGroup = {
      fieldIds,
      isDefault: raw.default !== false,
      isPageBreak,
      isShown: isShown(
        isSmart,
        raw.default !== false,
        fieldIds.every((id) => known.ids.has(id))
      ),
      isSmart,
      page,
      richText: textOf(fieldsOf(raw.richText).content) ?? "",
    };
    groups.push(group);
    for (const field of fields) {
      const parent = createEntry(readField(field), known);
      parent.group = group;
      parent.isShown = !(isSmart && parent.isKnown);
      for (const rule of listOf(field.dependentFieldFilters)) {
        const { dependentFormField, filters } = fieldsOf(rule);
        const child = createEntry(
          readField(fieldsOf(dependentFormField)),
          known
        );
        child.filter = fieldsOf(listOf(filters)[0]);
        child.group = group;
        child.isKnown = false;
        child.parent = parent.field.id;
        entries.set(child.field.id, child);
        parent.dependents.push(child.field.id);
      }
      // Dependent fields come first, in checks and in the answers.
      entries.set(parent.field.id, parent);
      updateDependents(entries, parent);
    }
  }
  const legal = readLegal(metaData, (raw) => {
    const entry = createEntry(readField(raw), {
      ids: new Set(),
      query: new Map(),
      values: {},
    });
    entry.value = false;
    entries.set(entry.field.id, entry);
    return entry.field.id;
  });
  const isPhoneKnown = !isBlank(properties.phone);
  const ownCountry = textOf(properties[phoneCountry]);
  // A number that somebody typed before may belong to any country.
  const isOpen = !isBlank(query.get("phone")) || (isPhoneKnown && !ownCountry);
  return {
    entries,
    groups,
    hasEmail: !isBlank(query.get("email")),
    hasPages: page > 0,
    legal,
    metaData,
    ...(!isOpen && {
      countryCode:
        (isPhoneKnown && ownCountry) || textOf(definition.countryCode) || "US",
    }),
  };
};

/** Forget the visitor whom the account recognized. */
export const forgetKnown = ({ entries, groups }: FormModel) => {
  const nobody: Known = { ids: new Set(), query: new Map(), values: {} };
  for (const entry of entries.values()) {
    entry.value = startValue(entry.field, nobody);
    entry.isShown = true;
  }
  for (const entry of entries.values()) {
    updateDependents(entries, entry);
  }
  for (const group of groups) {
    group.isShown = group.isDefault;
  }
};
