import { fieldsOf, isPresent, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { FormProblem } from "./forms-field.js";
import { problemOf } from "./forms-texts.js";

/** What the server of HubSpot says about the answers of a visitor. */
export interface FormVerdict {
  data: Fields;
  isAccepted: boolean;
  /** A text for the visitor, which does not keep the answers back. */
  warning: string;
}
/** Read a message from the frame that received the answers, if it is about this form. */
export const readVerdict = (
  message: Value,
  formId: string,
  formInstanceId: string | undefined
): FormVerdict | undefined => {
  const data = fieldsOf(message);
  const { accepted, formGuid } = data;
  const isOwn =
    isPresent(accepted) &&
    formGuid === formId &&
    (!formInstanceId || data.formInstanceId === formInstanceId);
  return isOwn
    ? {
        data,
        isAccepted: Boolean(accepted),
        warning: textOf(data.localizedVisitorWarningMessage) ?? "",
      }
    : undefined;
};
export const captchaProblem = "RECAPTCHA_VALIDATION_ERROR";
/** The problem of a whole form, by the name of its text. */
export const refusalOf = ({
  formSubmissionError,
  formSubmissionValidationType,
  localizedVisitorErrorMessage,
  status,
}: Fields): FormProblem | undefined => {
  if (status === 429) {
    return { key: "TOO_MANY_REQUESTS" };
  }
  const key =
    textOf(formSubmissionError) || textOf(formSubmissionValidationType);
  const message = textOf(localizedVisitorErrorMessage);
  return key && message ? { key, message } : undefined;
};
/** Problems of single fields, which only the server found. */
export const fieldRefusals = ({ validationResults }: Fields) =>
  listOf(validationResults).flatMap((item) => {
    const { fieldName, ...result } = fieldsOf(item);
    const id = textOf(fieldName);
    const key = textOf(result.formSubmissionValidationType);
    if (!id || !key) {
      return [];
    }
    const message = textOf(result.localizedVisitorErrorMessage);
    const problem: FormProblem = { key: problemOf(key) };
    if (message) {
      problem.message = message;
    }
    return [{ id, problem }];
  });

const siteOf = (hostname: string) =>
  hostname.replace(/^www\./u, "").replace(/^[^.]+\.(?=.+\.)/u, "");
/** Name the visitor in a link to another site of the account. */
export const withVisitor = (address: string, visit: Fields) => {
  const url = URL.canParse(address, location.href)
    ? new URL(address, location.href)
    : undefined;
  if (!url || siteOf(url.hostname) === siteOf(location.hostname)) {
    return address;
  }
  const [place = "", ...fragment] = address.split("#");
  const [path = "", ...rest] = place.split("?");
  const added = ["__hstc", "__hssc", "__hsfp"].flatMap((name) => {
    const value = textOf(visit[name]);
    return value ? [`${name}=${value}`] : [];
  });
  const query = [...added, rest.join("?")].filter(Boolean).join("&");
  return query ? [`${path}?${query}`, ...fragment].join("#") : address;
};
/** Leave the page, unless the address would run code in it. */
export const openAddress = (address: string) => {
  if (
    URL.canParse(address, location.href) &&
    /^https?:$/u.test(new URL(address, location.href).protocol)
  ) {
    location.assign(address);
  }
};
