import { fieldsOf, listOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { legalOptionsOf } from "./embed-consent.js";
import { messagingValues } from "./embed-notes.js";
import {
  captchaName,
  consentName,
  isConsentName,
  partsWithin,
} from "./embed-parts.js";
import type { EmbedForm } from "./embed-parts.js";
import type { EmbedState } from "./embed-state.js";
import { knownValues } from "./embed-values.js";

const version = {
  source: "forms-embed-static",
  sourceName: "forms-embed",
  sourceVersion: "1.0",
  sourceVersionMajor: "1",
  sourceVersionMinor: "0",
};
/** The release of HubSpot's form frame that this package follows. */
export const embedVersion = "static-1.7176";
/** HubSpot names some languages in its own way. */
const languages = new Map([
  ["AF_ZA", "af"],
  ["DA_DK", "da"],
  ["EL_GR", "el"],
  ["ET_EE", "et"],
  ["HI_IN", "hi"],
  ["KO_KR", "ko"],
  ["LT_LT", "lt"],
  ["SK_SK", "sk"],
  ["VI_VN", "vi"],
]);
const regional = new Set(
  "AR_EG CA_ES EN_GB ES_MX FR_CA HE_IL PT_BR PT_PT ZH_CN ZH_HK ZH_TW".split(" ")
);
const languageFor = (locale: string) => {
  const name = locale.toUpperCase();
  return (
    languages.get(name) ??
    (regional.has(name) ? name.toLowerCase().replace("_", "-") : undefined) ??
    locale.toLowerCase()
  );
};

export interface ContextHost {
  captchaStatus: string;
  emailStatus: string;
  form: EmbedForm;
  formId: string;
  metadata: Fields;
  /** Facts about the page around the form. */
  page: Fields;
  portalId: string;
  region: string;
  state: EmbedState;
}
/** What HubSpot wants to know besides the answers, for `hs_context`. */
export const contextOf = ({
  captchaStatus,
  emailStatus,
  form,
  formId,
  metadata,
  page,
  portalId,
  region,
  state,
}: ContextHost): Fields => {
  const shown = state.shown().filter(({ part }) => part.name !== captchaName);
  const names = new Set(shown.map(({ part }) => part.name));
  const { [messagingValues]: messages, ...extra } = metadata;
  const allowed = Object.entries(fieldsOf(messages)).filter(([name]) =>
    names.has(consentName(name.split(":")[0] ?? ""))
  );
  return {
    ...version,
    ...page,
    allPageIds: {},
    boolCheckBoxFields: shown
      .filter(({ part }) => part.kind === "singleCheckbox")
      .map(({ part }) => part.name)
      .join(","),
    captchaStatus,
    emailResubscribeStatus: emailStatus,
    fieldValues: knownValues(
      [...state.answers.values()].filter(
        ({ part }) =>
          part.name !== captchaName &&
          (!isConsentName(part.name) || names.has(part.name))
      )
    ),
    formDefinitionUpdatedAt: form.updatedAt,
    legalConsentOptions: legalOptionsOf(
      form.steps.flatMap(partsWithin).find(({ kind }) => kind === "dataPrivacy")
    ),
    locale: languageFor(form.locale),
    pageId: null,
    renderedFieldsIds: [...names],
    shortenedFieldsIds: [...state.shortened],
    ...extra,
    ...(allowed.length > 0 && {
      [messagingValues]: Object.fromEntries(allowed),
    }),
    env: "prod",
    formId,
    portalId: Number(portalId),
    region,
  };
};

/** Problems of single questions, which only the server found. */
export const refusalsOf = ({ validationResults }: Fields) =>
  listOf(validationResults).flatMap((item) => {
    const result = fieldsOf(item);
    const name = textOf(result.propertyReference);
    const key = textOf(result.formSubmissionValidationType);
    const message = textOf(result.localizedVisitorErrorMessage);
    return name && key
      ? [{ name, problem: { key, ...(message && { message }) } }]
      : [];
  });
