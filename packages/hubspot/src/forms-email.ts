import { fieldsOf, isText, parseFields, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { scriptNames } from "./forms-definition.js";
import type { FormField, FormProblem } from "./forms-field.js";
import { textsOf } from "./forms-options.js";
import { request } from "./page-request.js";

const send = async (
  endpoint: string,
  path: string,
  query: Record<string, string>,
  email: string,
  signal: AbortSignal
) => {
  const { status, text } = await request({
    body: email,
    headers: {
      accept: "application/json, text/plain, */*",
      "content-type": "text/plain",
    },
    signal,
    url: `${endpoint}/emailcheck/v1/${path}?${new URLSearchParams([...scriptNames, ...Object.entries(query)])}`,
  });
  return !signal.aborted && status >= 200 && status < 300 ? text : undefined;
};
export interface EmailHost {
  endpoint: string;
  formId: string;
  portalId: string;
  signal: AbortSignal;
}
/** Ask HubSpot whether an address exists, and whether its owner wants emails. */
export const checkEmail = async (
  { endpoint, formId, portalId, signal }: EmailHost,
  { validation }: FormField,
  email: string
) => {
  const text = await send(
    endpoint,
    "json-ext",
    {
      formId,
      includeFreemailSuggestions: String(!validation.useDefaultBlockList),
      portalId,
    },
    email,
    signal
  );
  return parseFields(text);
};
/** Send an email with which the visitor can subscribe again. */
export const subscribeAgain = async (
  { endpoint, formId, portalId, signal }: EmailHost,
  email: string
) =>
  (await send(
    endpoint,
    "form-resubscribe",
    {
      formId,
      portalId,
      // HubSpot expects these two encoded once more.
      resub_form_address: encodeURIComponent(location.href),
      resub_form_name: encodeURIComponent(document.title),
    },
    email,
    signal
  )) !== undefined;

const listed = (value: Value) =>
  isText(value) ? value.split(",").map((item) => item.trim()) : [];
/** What an answer about an address means for a form. */
export const readEmailAnswer = (
  answer: Fields,
  { validation }: FormField,
  options: Fields,
  isSubscribed: boolean
) => {
  const email = textOf(answer.email) ?? "";
  const domain = email.split("@")[1]?.toLowerCase() ?? "";
  const { emailFree, emailShouldResubscribe, success } = answer;
  const suggestion = textOf(answer.emailSuggestion);
  const errors: FormProblem[] = [];
  const infos: FormProblem[] = [];
  const blocked = [
    ...listed(fieldsOf(validation).data),
    ...textsOf(options.blockedDomains),
    ...textsOf(options.manuallyBlockedEmailDomain),
  ];
  if (blocked.includes(domain)) {
    errors.push({ key: "manuallyBlockedEmailDomain", values: { domain } });
  }
  if (validation.useDefaultBlockList && emailFree) {
    errors.push({ key: "forbiddenEmailDomain", values: { domain } });
  }
  if (!success) {
    errors.push({ key: "invalidEmail" });
  }
  if (isSubscribed) {
    infos.push({ key: "emailOptIn" });
  } else if (success && emailShouldResubscribe) {
    infos.push({
      isAction: true,
      key: "resubscribeMessage",
      values: { email },
    });
  }
  if (suggestion) {
    infos.push({
      isAction: true,
      key: "emailSuggestion",
      values: { email: suggestion },
    });
  }
  return { errors, infos };
};
