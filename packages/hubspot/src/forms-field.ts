import {
  fieldsOf,
  isFields,
  isFlag,
  isNumber,
  isPresent,
  isText,
  listOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/** What a visitor enters. Files stay as the browser gives them. */
export type FormValue = File[] | boolean | string | string[] | null;
export interface FormChoice {
  label: string;
  value: string;
}
/** A message about a field, by the name of its text. */
export interface FormProblem {
  isAction?: boolean;
  key: string;
  /** The text of HubSpot's server, for problems that have no text here. */
  message?: string;
  values?: Record<string, string>;
}
/** What a visitor has done with a field, which decides when its problems appear. */
export interface FormTouch {
  blurred: boolean;
  changed: boolean;
  focused: boolean;
  touched: boolean;
  updating: boolean;
}
/** A field as the account set it up. */
export interface FormField {
  choices: FormChoice[];
  defaultValue: string;
  description?: string | undefined;
  fieldType: string;
  /** Text below a consent box, in the HTML of the account. */
  footer?: string | undefined;
  hidden: boolean;
  id: string;
  isLabelHidden: boolean;
  isMultiple: boolean;
  label?: string | undefined;
  metaData: Map<string, string>;
  name: string;
  placeholder: string;
  required: boolean;
  selected: string[];
  type: string;
  useCountryCodeSelect: boolean;
  validation: Fields;
}
export interface FormEntry {
  dependents: string[];
  errors: FormProblem[];
  field: FormField;
  /** The rule of the parent's value that shows this field. */
  filter?: Fields;
  group?: FormGroup;
  infos: FormProblem[];
  isKnown: boolean;
  parent?: string;
  isShown: boolean;
  touch: FormTouch;
  value: FormValue;
}
export interface FormGroup {
  /** Smart groups replace known fields with others. The default ones come back. */
  isDefault: boolean;
  isPageBreak: boolean;
  isShown: boolean;
  isSmart: boolean;
  fieldIds: string[];
  page: number;
  richText: string;
}

export const untouched: FormTouch = {
  blurred: false,
  changed: false,
  focused: false,
  touched: false,
  updating: false,
};
/** Whether a value, setting or answer says nothing. */
export const isBlank = (value: FormValue | Value) => {
  if (value === null || value === undefined) {
    return true;
  }
  if (Array.isArray(value)) {
    return value.length === 0;
  }
  if (value === true || value === false) {
    return false;
  }
  return isText(value)
    ? !value.trim()
    : isFields(value) && Object.keys(value).length === 0;
};
// A file from a form in a frame belongs to the classes of that frame.
export const isFile = (item: File | string): item is File =>
  Object.prototype.toString.call(item) === "[object File]";
/** HubSpot's settings hold flags as text. */
export const flagOf = (value: Value) => {
  const text = String(value).toLowerCase();
  return text === "true" || (text === "false" ? false : undefined);
};
const plainText = (value: Value) =>
  isText(value) || isNumber(value) || isFlag(value) ? String(value) : undefined;
/** Labels hold HTML entities, which a list of choices cannot show. */
export const decodeText = (html: string) => {
  const area = document.createElement("textarea");
  area.innerHTML = html;
  return area.value;
};

const contacts = "0-1";
const prefixes = new Map([
  ["0-19", "FEEDBACK_SUBMISSION."],
  ["0-5", "TICKET."],
]);
/** Fields of anything but a contact carry the kind of object in their name. */
export const fieldId = (raw: Fields) => {
  const kind = textOf(raw.objectTypeId) ?? "";
  const name = textOf(raw.name) ?? "";
  const own = textOf(raw.propertyObjectType);
  const prefix =
    prefixes.get(kind) ??
    (own === "TICKET" || own === "FEEDBACK_SUBMISSION" ? `${own}.` : "");
  if (prefix || !kind || kind === contacts) {
    return `${prefix}${name}`;
  }
  return `${kind}/${name}`;
};
/** A list of names and values, as HubSpot stores its settings. */
export const metaOf = (value: Value) =>
  new Map(
    listOf(value).flatMap((item) => {
      const { name, value: content } = fieldsOf(item);
      return isText(name) && isPresent(content)
        ? [[name, plainText(content) ?? JSON.stringify(content)] as const]
        : [];
    })
  );
export const readField = (raw: Fields): FormField => {
  const metaData = metaOf(raw.metaData);
  // Some settings hide a whole set of others in one value.
  const more = {
    ...raw,
    ...Object.fromEntries(metaData),
    ...parseFields(metaData.get("secondaryProps")),
  };
  return {
    choices: listOf(more.options).map((item) => {
      const { label, value } = fieldsOf(item);
      return { label: plainText(label) ?? "", value: plainText(value) ?? "" };
    }),
    defaultValue: plainText(more.defaultValue) ?? "",
    description: textOf(more.description),
    fieldType:
      textOf(more.ratingType)?.toLowerCase() || textOf(more.fieldType) || "",
    footer: textOf(more.footer),
    hidden: flagOf(more.hidden) ?? false,
    id: fieldId(raw),
    isLabelHidden: flagOf(more.labelHidden) ?? false,
    isMultiple: flagOf(more.isMultipleFileUpload) ?? false,
    label: textOf(more.label),
    metaData,
    name: textOf(raw.name) ?? "",
    placeholder:
      plainText(more.unselectedLabel) || plainText(more.placeholder) || "",
    required: flagOf(more.required) ?? false,
    selected: listOf(more.selectedOptions).flatMap(
      (item) => plainText(item) ?? []
    ),
    type: textOf(more.type) ?? "",
    useCountryCodeSelect: flagOf(more.useCountryCodeSelect) ?? false,
    validation: fieldsOf(more.validation),
  };
};
