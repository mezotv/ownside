import { readCookie } from "@ownside/core/cookies";
import { fieldsOf, isFields, parseValue, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { hostsOf } from "./hosts.js";

/** A request that failed, with the names that HubSpot gives these errors. */
export class FormRequestError extends Error {
  readonly eventType: string;
  readonly response: { data: Value; status: number } | undefined;
  constructor(status: number, data: Value, eventType = "DEFINITION_FAILURE") {
    super(
      status ? `Request failed with status code ${status}` : "Network Error"
    );
    this.name = "FormRequestError";
    this.eventType = eventType;
    this.response = status ? { data, status } : undefined;
  }
}
export interface FormAnswer {
  data: Fields;
  region?: string;
}

/** Reasons that HubSpot names, by status and text of the answer. */
const reasons = [
  [404, /resource not found|form not found/iu, "DEFINITION_NOT_FOUND"],
  [400, /form guid/iu, "INVALID_FORM_GUID"],
  [400, /you cannot embed this type of form/iu, "NON_EMBEDDABLE_FORM"],
  [400, /IP_ADDRESS_IS_PROBABLY_A_BOT/iu, "IP_ADDRESS_IS_PROBABLY_A_BOT"],
  [400, /SUBMISSION_PERIOD_ENDED/iu, "SUBMISSION_PERIOD_ENDED"],
  [429, /RATE_LIMIT_EXCEEDED/iu, "RATE_LIMIT_EXCEEDED"],
  [403, /not an embed version 2 or 3 form/iu, "NON_EMBEDDABLE_EDITOR2_FORM"],
  [403, /(?:)/u, "FORBIDDEN"],
] as const;
export const newerForm = "NON_EMBEDDABLE_EDITOR2_FORM";
const reasonOf = ({ response }: FormRequestError) => {
  const { error, message } = fieldsOf(response?.data);
  const text = textOf(message) || textOf(error) || "";
  return reasons.find(
    ([status, pattern]) => status === response?.status && pattern.test(text)
  )?.[2];
};
/** HubSpot names the version of its script in the requests of its forms. */
export const scriptNames = new Map([
  ["hs_static_app", "forms-embed"],
  ["hs_static_app_version", "1.11712"],
  ["X-HubSpot-Static-App-Info", "forms-embed-1.11712"],
]);
const load = async (address: URL, signal: AbortSignal): Promise<FormAnswer> => {
  for (const [name, value] of scriptNames) {
    address.searchParams.set(name, value);
  }
  let answer: Response;
  try {
    answer = await fetch(address, {
      credentials: "same-origin",
      headers: { accept: "application/json, text/plain, */*" },
      signal,
    });
  } catch {
    signal.throwIfAborted();
    throw new FormRequestError(0, undefined);
  }
  const text = await answer.text();
  const data = parseValue(text);
  if (!answer.ok || !isFields(data)) {
    throw new FormRequestError(answer.status, data ?? text);
  }
  const region = answer.headers.get("x-origin-hublet");
  return region ? { data, region } : { data };
};

/** A page of a call to action passes the visitor in its address. */
const visitorOf = (permits: boolean) => {
  if (!permits) {
    return "";
  }
  const known = readCookie("hubspotutk") ?? "";
  return /hs-web-interactive-[^-]*-\d+/u.test(location.href)
    ? new URLSearchParams(location.search).get("utk") || known
    : known;
};
const guid = /^\{?[\da-f]{8}-?(?:[\da-f]{4}-?){3}[\da-f]{12}\}?$/iu;

const addressOf = (values: Fields, permitsVisitor: boolean) => {
  const base =
    textOf(values.formsBaseUrl) ?? hostsOf(textOf(values.region)).forms;
  const path = `embed/v3/form/${values.portalId}/${values.formId}/json${values.useDraft ? "/draft" : ""}`;
  const address = new URL(
    textOf(values.embedDefinitionUrl) ?? `${base.replace(/\/$/u, "")}/${path}`,
    location.href
  );
  const visitor = textOf(values.hutk) ?? visitorOf(permitsVisitor);
  if (visitor) {
    address.searchParams.set("hutk", visitor);
  }
  const query = new URLSearchParams(location.search);
  if (query.get("allowUnpublished") === "true") {
    address.searchParams.set("allowUnpublished", "true");
  }
  return address;
};
const copyOf = ({ formId, portalId, region }: Fields) => {
  const place = region && region !== "na1" ? `-${region}` : "";
  return new URL(
    `https://hubspot-forms-static-embed${place}.s3.amazonaws.com/prod/${portalId}/${formId}.json.gz`
  );
};

/**
 * Load the description of a form. HubSpot keeps a copy elsewhere, for when its own
 * servers fail. `failed` hears about the first failure then.
 */
export const loadDefinition = async (
  values: Fields,
  permitsVisitor: boolean,
  signal: AbortSignal,
  failed: (error: FormRequestError) => void
): Promise<FormAnswer> => {
  if (!guid.test(String(values.formId))) {
    throw new Error("INVALID_FORM_GUID");
  }
  if (!/^\d+$/u.test(String(values.portalId))) {
    throw new Error("INVALID_PORTAL_ID");
  }
  try {
    return await load(addressOf(values, permitsVisitor), signal);
  } catch (error) {
    if (!(error instanceof FormRequestError)) {
      throw error;
    }
    const reason = reasonOf(error);
    if (reason) {
      throw new Error(reason, { cause: error });
    }
    if (values.embedDefinitionUrl) {
      throw error;
    }
    failed(error);
    try {
      return await load(copyOf(values), signal);
    } catch {
      signal.throwIfAborted();
      throw new FormRequestError(
        error.response?.status ?? 0,
        error.response?.data,
        "FALLBACK_DEFINITION_FAILURE"
      );
    }
  }
};
