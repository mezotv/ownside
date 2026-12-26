import { isCallable } from "@ownside/core/callable";
import {
  fieldsOf,
  isFields,
  isNumber,
  isText,
  listOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { flagOf, isBlank } from "./forms-field.js";
import type { FormValue } from "./forms-field.js";

/** The form in the page. Pages with jQuery get it as a jQuery object. */
export type FormElement = HTMLElement | null;
export interface SubmittedValue {
  name: string;
  value: FormValue;
}
export interface InvalidField {
  /** The name of each problem, with the values that belong to its text. */
  errors: [name: string, values?: Record<string, string>][];
  id: string;
  value: FormValue;
}
/** What HubSpot tells the page about a form, with the arguments of each event. */
export interface FormEvents {
  onAnalyticEvent: [name: string, detail: Fields];
  onBeforeFormInit: [options: FormOptions];
  onBeforeFormSubmit: [form: FormElement, values: SubmittedValue[]];
  onBeforeValidationInit: [form: FormElement];
  onFormDefinitionFetchError: [form: FormElement, error: Error | string];
  onFormDefinitionFetchSuccess: [definition: Fields];
  onFormError: [
    name: string,
    error: null,
    detail: Fields | readonly InvalidField[],
  ];
  onFormFailedValidation: [form: FormElement];
  onFormReady: [form: FormElement];
  onFormSubmit: [form: FormElement, values: SubmittedValue[]];
  onFormSubmitted: [
    form: FormElement,
    detail: {
      redirectUrl: string;
      submissionValues: Record<string, FormValue>;
    },
  ];
  onPageChange: [page: number];
  onReady: [form: FormElement];
  onRenderError: [name: string, error: Error | string, detail?: Value];
}
export type FormEvent = keyof FormEvents;
export type FormListener<Name extends FormEvent> = (
  ...input: FormEvents[Name]
) => void;
export type FormEventCallbacks = {
  [Name in FormEvent]?: FormListener<Name>;
};
export type FormCallbacks = FormEventCallbacks & {
  /** Facts to send with the answers. */
  getExtraMetaDataBeforeSubmit?: () => Fields | null | undefined;
};
/** Colors and sizes, which replace those of the account. */
export interface FormStyle {
  backgroundWidth?: string;
  clickedLinkColor?: string;
  fontFamily?: string;
  helpTextColor?: string;
  helpTextSize?: string;
  labelTextColor?: string;
  labelTextSize?: string;
  legalConsentTextColor?: string;
  legalConsentTextSize?: string;
  linkColor?: string;
  submitAlignment?: string;
  submitColor?: string;
  submitFontColor?: string;
  submitSize?: string;
  thankYouTextColor?: string;
  thankYouTextSize?: string;
}
/** The options of `hbspt.forms.create()`. */
export type FormOptions = FormCallbacks & {
  abTestId?: string;
  blockedDomains?: string[];
  contentType?: string;
  /** CSS in place of the account's. An empty text leaves the form unstyled. */
  css?: string;
  cssClass?: string;
  cssRequired?: string;
  /** Show the usual fields to visitors whom the account knows. */
  deactivateSmartForm?: boolean;
  embedDefinitionUrl?: string;
  errorClass?: string;
  errorMessageClass?: string;
  followUpEmailCampaignId?: string;
  followUpEmailId?: string;
  followUpId?: string;
  formData?: { cssClass?: string };
  formId: string;
  /** Tells several copies of one form apart. */
  formInstanceId?: string;
  formsBaseUrl?: string;
  goToWebinarWebinarKey?: string;
  hsFormKey?: string;
  hutk?: string;
  /** Leave out what the account knows about the visitor. */
  ignoreCurrentValues?: boolean;
  inlineMessage?: string;
  isEnterSubmitDisabled?: boolean;
  isInsideFrame?: boolean;
  isMobileResponsive?: boolean;
  /** Thank the visitor without sending anything. */
  isTestPage?: boolean;
  locale?: string;
  manuallyBlockedEmailDomain?: string[];
  notificationRecipients?: string;
  pageId?: number | string;
  pageName?: string;
  pageTitle?: string;
  pageUrl?: string;
  portalId: number | string;
  /** Known values of contact fields. */
  properties?: Fields;
  rawInlineMessage?: string;
  redirectUrl?: string;
  referrer?: string;
  region?: string;
  /** Put the form into a frame, away from the CSS of the page. */
  renderFrame?: boolean;
  sfdcCampaignId?: string;
  showInlineMessageInitially?: boolean;
  style?: FormStyle;
  submitButtonClass?: string;
  submitText?: string;
  /** Where the form appears. By default, it follows the calling script. */
  target?: string;
  /** Texts by language and name, such as `en.required` or `en.fieldLabels.email`. */
  translations?: Fields;
  useDraft?: boolean;
  /** Older names of other options. */
  validationOptions?: {
    errorClass?: string;
    forbiddenDomains?: string[];
    lang?: string;
    messageClass?: string;
  };
  webinarId?: string;
  webinarSource?: string;
  __INTERNAL__CONTEXT?: {
    disableAnalyticReporting?: boolean;
    disableRedirect?: boolean;
  };
};
/** Options, with functions apart from data. */
export interface FormSetup {
  callbacks: FormCallbacks;
  values: Fields;
}

const flags = new Set([
  "deactivateSmartForm",
  "ignoreCurrentValues",
  "isBuilder",
  "isEnterSubmitDisabled",
  "isInsideFrame",
  "isMobileResponsive",
  "isPreview",
  "isTestPage",
  "previewMode",
  "renderFrame",
  "showInlineMessageInitially",
  "useDraft",
]);
const ids = new Set(["pageId", "portalId"]);
const lists = new Set(["blockedDomains", "manuallyBlockedEmailDomain"]);
const records = new Set([
  "properties",
  "style",
  "translations",
  "validationOptions",
]);
const texts = new Set([
  "cssClass",
  "embedDefinitionUrl",
  "env",
  "errorClass",
  "errorMessageClass",
  "formId",
  "formInstanceId",
  "formsBaseUrl",
  "inlineMessage",
  "locale",
  "redirectUrl",
  "region",
  "submitButtonClass",
  "submitText",
  "target",
]);
const clean = (name: string, value: Value): Value => {
  if (flags.has(name)) {
    return flagOf(value);
  }
  if (ids.has(name)) {
    return isText(value) || isNumber(value)
      ? String(value).trim() || undefined
      : undefined;
  }
  if (texts.has(name)) {
    const text = isText(value) && value ? value.trim() : undefined;
    return name === "formsBaseUrl" ? text?.replace(/\/$/u, "") : text;
  }
  if (lists.has(name)) {
    return Array.isArray(value) && value.length > 0 ? value : undefined;
  }
  return records.has(name) && (!isFields(value) || isBlank(value))
    ? undefined
    : value;
};
const split = (options: Partial<FormOptions>): FormSetup => {
  const callbacks: [string, () => void][] = [];
  const values: [string, Value][] = [];
  for (const [name, value] of Object.entries(options)) {
    if (isCallable(value)) {
      // SAFETY: Only the names of events tell their functions apart.
      callbacks.push([name, value as () => void]);
    } else {
      // SAFETY: Everything but functions is data that JSON can carry.
      values.push([name, value as Value]);
    }
  }
  return {
    // SAFETY: The names and functions come from the same options.
    callbacks: Object.fromEntries(callbacks) as FormCallbacks,
    values: Object.fromEntries(values),
  };
};
/** The options of a page without blanks and with real flags. */
export const readOptions = (options: FormOptions): FormSetup => {
  const { callbacks, values } = split(options);
  const cleaned = Object.fromEntries(
    Object.entries(values)
      .map(([name, value]) => [name, clean(name, value)] as const)
      .filter(([, value]) => value !== undefined)
  );
  return {
    callbacks,
    values: {
      isBuilder: false,
      isMobileResponsive: true,
      isPreview: false,
      isTestPage: false,
      ...(cleaned.pageId &&
        !cleaned.isInsideFrame && { isCMSModuleEmbed: true }),
      ...cleaned,
    },
  };
};
/** Add options to those of a form. Older names give way to the new ones. */
export const mergeOptions = (
  before: FormSetup,
  options: Partial<FormOptions>
): FormSetup => {
  const { callbacks, values } = split(options);
  const { errorClass, forbiddenDomains, lang, messageClass } = fieldsOf(
    values.validationOptions
  );
  const base = isText(values.formsBaseUrl) && {
    formsBaseUrl: values.formsBaseUrl.replace(/\/$/u, ""),
  };
  return {
    callbacks: { ...before.callbacks, ...callbacks },
    values: {
      ...before.values,
      ...(lang && { locale: lang }),
      ...(errorClass && { errorClass }),
      ...(messageClass && { errorMessageClass: messageClass }),
      ...(forbiddenDomains && { blockedDomains: forbiddenDomains }),
      ...values,
      ...base,
    },
  };
};
/** The options in one record, as the page knows them. */
export const joinOptions = ({ callbacks, values }: FormSetup): FormOptions =>
  // SAFETY: Both parts come from options of this type.
  ({ ...values, ...callbacks }) as FormOptions;
/** The list of texts in an option. */
export const textsOf = (value: Value) => listOf(value).filter(isText);
