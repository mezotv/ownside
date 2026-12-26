import {
  fieldsOf,
  isFields,
  isNumber,
  isPresent,
  isText,
  listOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

export interface Choice {
  isSelected: boolean;
  label: string;
  value: string;
}
/** A step, row, text, field or button of a form from HubSpot's newer editor. */
export interface Part {
  /** Rules that show or hide this part. */
  controlledBy: readonly string[];
  id: string;
  isConcealed: boolean;
  isGroup: boolean;
  isRequired: boolean;
  kind: string;
  label: string;
  /** Names the property that the answer belongs to, such as `0-1/email`. */
  name: string;
  options: readonly Choice[];
  parts: readonly Part[];
  source: Fields;
}

/** Texts and numbers both name parts and rules. */
export const nameOf = (value: Value) =>
  isText(value) || isNumber(value) ? String(value) : "";
const readChoice = (value: Value): Choice => {
  const { label, selected, value: own } = fieldsOf(value);
  return {
    isSelected: selected === true,
    label: textOf(label) ?? "",
    value: nameOf(own),
  };
};
export const readPart = (value: Value): Part => {
  const source = fieldsOf(value);
  const { modules } = source;
  return {
    controlledBy: listOf(source.controllingRuleIds).map(nameOf),
    id: nameOf(source.id),
    isConcealed: source.conditionallyHidden === true,
    isGroup: Array.isArray(modules),
    isRequired: source.required === true,
    kind: textOf(source.type) ?? "",
    label: textOf(source.label) ?? "",
    name: textOf(source.propertyReference) ?? "",
    options: listOf(source.options).map(readChoice),
    parts: listOf(modules).map(readPart),
    source,
  };
};
/** Every part inside of a part, in the order of the page. */
export const partsWithin = (part: Part): Part[] =>
  part.isGroup ? part.parts.flatMap(partsWithin) : [part];

export const emailName = "0-1/email";
export const captchaName = "g-recaptcha-response";
export const consentName = (id: string) => `EMAIL_CONSENT.${id}.main`;
export const isConsentName = (name: string) =>
  /^EMAIL_CONSENT\.[^.]+\.main$/u.test(name);
export const legalBasisBox = "legal_basis_for_processing_checkbox";
export const givenConsent = "Freely given consent from contact";
const texts = new Set([
  "divider",
  "emailTrackingConsent",
  "heading",
  "image",
  "privacyPolicyText",
  "richText",
]);
export const isTextPart = ({ kind }: Part) => texts.has(kind);
export const isCaptcha = ({ kind }: Part) =>
  kind === "reCaptcha2" || kind === "reCaptcha3";

/** How a form asks for the consent to process data. */
export const privacyMode = ({
  isLegitimateInterest,
  processingConsentType,
}: Fields) => {
  if (!processingConsentType) {
    return "none";
  }
  if (isLegitimateInterest) {
    return "interest";
  }
  return processingConsentType === "IMPLICIT" ? "implicit" : "separate";
};
const box = (part: Part, name: string, label: string, isRequired: boolean) => ({
  ...part,
  controlledBy: [],
  isConcealed: false,
  isGroup: false,
  isRequired,
  kind: "singleCheckbox",
  label,
  name,
  options: [],
  parts: [],
  source: {},
});
/** The check boxes in which a visitor agrees to messages and to processing. */
export const privacyBoxes = (part: Part) => {
  const mode = privacyMode(part.source);
  if (mode !== "implicit" && mode !== "separate") {
    return [];
  }
  const boxes = listOf(part.source.communicationConsentCheckboxes).map(
    (value) => {
      const { communicationTypeId, label, required } = fieldsOf(value);
      return box(
        part,
        `LEGAL_CONSENT.subscription_type_${nameOf(communicationTypeId)}`,
        textOf(label) ?? "",
        required === true
      );
    }
  );
  if (mode === "separate") {
    const { processingConsentCheckboxLabel: label } = part.source;
    boxes.push(
      box(part, "LEGAL_CONSENT.processing", textOf(label) ?? "", true)
    );
  }
  return boxes;
};
/** The questions that one part of the page asks. */
const questionsOf = (part: Part): Part[] => {
  if (part.kind === "dataPrivacy") {
    return privacyBoxes(part);
  }
  if (part.kind === "emailConsent") {
    const { displayMode, subscriptionCheckboxes, text } = part.source;
    const isNeeded =
      displayMode === "CHECKBOX_LIST" &&
      listOf(subscriptionCheckboxes).some(
        (item) => fieldsOf(item).required === true
      );
    return [
      {
        ...box(
          part,
          consentName(part.id),
          textOf(text) ?? "",
          part.isRequired || isNeeded
        ),
        controlledBy: part.controlledBy,
        isConcealed: part.isConcealed,
      },
    ];
  }
  if (isCaptcha(part)) {
    return [{ ...box(part, captchaName, "ReCaptcha", true), kind: part.kind }];
  }
  const [basis] = part.options;
  const own = part.name ? [part] : [];
  return part.kind === "legalBasisForProcessing" &&
    basis?.value === givenConsent
    ? [box(part, legalBasisBox, basis.label, true), ...own]
    : own;
};

export interface Rule {
  action: Fields;
  filter: Fields;
  id: string;
  kind: string;
  /** Steps that the action shows or leaves out. */
  steps: readonly string[];
  /** The step that comes next. */
  target: string;
}
const readRule = (value: Value): Rule => {
  const { action, filter, id } = fieldsOf(value);
  const detail = fieldsOf(action);
  return {
    action: detail,
    filter: fieldsOf(filter),
    id: nameOf(id),
    kind: textOf(detail.type) ?? "",
    steps: listOf(detail.stepIds).map(nameOf),
    target: nameOf(detail.stepId),
  };
};
/** Filters without conditions about known answers, for forms that ask everything. */
const withoutKnown = (filter: Fields): Fields | undefined => {
  if (filter.type === "filter") {
    return fieldsOf(filter.operation).type === "shortened" ? undefined : filter;
  }
  if (filter.type === "group") {
    const filters = listOf(filter.filters)
      .map((item) => withoutKnown(fieldsOf(item)))
      .filter(isPresent);
    return filters.length > 0 ? { ...filter, filters } : undefined;
  }
  return filter;
};
const orderOf = (value: Value) => Number(fieldsOf(value).order) || 0;
const readRules = (value: Value, isShortening: boolean) =>
  Object.values(fieldsOf(value))
    .toSorted((one, other) => orderOf(one) - orderOf(other))
    .map(readRule)
    .flatMap((rule) => {
      const filter = isShortening ? rule.filter : withoutKnown(rule.filter);
      return filter ? [{ ...rule, filter }] : [];
    });

export interface EmbedForm {
  after: readonly Part[];
  fonts: readonly Fields[];
  formType: Value;
  isPublished: boolean;
  locale: string;
  portalId: string;
  /** Everything that rules can show or hide, by step. */
  questions: ReadonlyMap<string, readonly Part[]>;
  rules: readonly Rule[];
  settings: Fields;
  steps: readonly Part[];
  style: Fields;
  translations: Fields;
  updatedAt: Value;
}
const findButton = (step: Part) =>
  partsWithin(step).find(({ kind }) => kind === "submitButton");
/** Earlier steps can send the form too, once no other step follows them. */
const withButtons = (steps: readonly Part[]) => {
  const last = steps.at(-1);
  const button = last && findButton(last);
  if (!button || steps.length < 2) {
    return steps;
  }
  return steps.map((step) =>
    step === last
      ? step
      : {
          ...step,
          parts: step.parts.map((part) =>
            part.kind === "navigationRow" &&
            part.parts.some(({ kind }) => kind === "nextButton")
              ? {
                  ...part,
                  // The copy needs an ID of its own.
                  parts: [
                    ...part.parts,
                    { ...button, id: `${button.id}-copy-${step.id}` },
                  ],
                }
              : part
          ),
        }
  );
};
/** Read a description of a form. A mistake in its outline throws. */
export const readForm = (data: Fields): EmbedForm => {
  const form = fieldsOf(data.form);
  const settings = fieldsOf(data.settings);
  const steps = listOf(form.modules).map(readPart);
  const after = listOf(fieldsOf(data.postSubmit).modules).map(readPart);
  const all = [...steps, ...after];
  for (const { id, isGroup, kind } of all) {
    if (kind !== "step" || !isGroup) {
      throw new Error(`Part ${id} of the form is a ${kind} and not a step`);
    }
  }
  return {
    after,
    fonts: listOf(data.hsCdnGoogleFonts).filter(isFields),
    formType: form.type,
    isPublished: data.isPublished !== false,
    locale: textOf(settings.locale) || "en",
    portalId: nameOf(data.portalId),
    questions: new Map(
      all
        .toSorted((one, other) => Number(one.id) - Number(other.id))
        .map((step) => [
          step.id,
          partsWithin(step).flatMap((part) =>
            isTextPart(part) ? [part] : questionsOf(part)
          ),
        ])
    ),
    rules: readRules(form.logicRules, settings.shortenForm === true),
    settings,
    steps: withButtons(steps),
    style: fieldsOf(data.style),
    translations: fieldsOf(data.translations),
    updatedAt: form.lastUpdatedAt,
  };
};
