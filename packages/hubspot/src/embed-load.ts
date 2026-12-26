import { parseFields, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { readForm } from "./embed-parts.js";
import type { EmbedForm } from "./embed-parts.js";
import { hostsOf } from "./hosts.js";

export interface EmbedName {
  formId: string;
  portalId: string;
  region: string;
}
/** The description of a form, or the name of the reason that there is none. */
export type EmbedDefinition =
  | { failure: string }
  | { form: EmbedForm; region: string };

/** Problems that HubSpot tells with status 400, by a part of the message. */
const refusals = new Map([
  ["form guid", "INVALID_FORM_GUID"],
  ["you cannot fetch this type of form", "NON_EMBEDDABLE_FORM"],
  ["ip_address_is_probably_a_bot", "IP_ADDRESS_IS_PROBABLY_A_BOT"],
  ["submission_period_ended", "SUBMISSION_PERIOD_ENDED"],
]);
const failureOf = (status: number, body: Fields) => {
  const message = (textOf(body.message) ?? "").toLowerCase();
  if (status === 404 && message.includes("form not found")) {
    return "DEFINITION_NOT_FOUND";
  }
  if (status === 429 && message.includes("rate_limit_exceeded")) {
    return "RATE_LIMIT_EXCEEDED";
  }
  if (status === 403) {
    return "FORBIDDEN";
  }
  return status === 400
    ? [...refusals].find(([part]) => message.includes(part))?.[1]
    : undefined;
};
const ask = async (url: string, signal: AbortSignal) => {
  const answer = await fetch(url, { mode: "cors", signal });
  return {
    data: parseFields(await answer.text()),
    isFine: answer.ok,
    region: answer.headers.get("x-origin-hublet"),
    status: answer.status,
  };
};
/** Load the description of a form, or the copy of it when HubSpot is down. */
export const loadEmbed = async (
  { formId, portalId, region }: EmbedName,
  signal: AbortSignal
): Promise<EmbedDefinition> => {
  const path = `${portalId}/${formId}`;
  try {
    const first = await ask(
      `${hostsOf(region).forms}/embed/v4/render-definition/${path}`,
      signal
    );
    if (first.isFine && first.data) {
      return { form: readForm(first.data), region: first.region || region };
    }
    const failure = failureOf(first.status, first.data ?? {});
    if (failure) {
      return { failure };
    }
  } catch (error) {
    if (signal.aborted) {
      throw error;
    }
  }
  try {
    const place = region === "na1" ? "" : `-${region}`;
    const copy = await ask(
      `https://hubspot-forms-static-embed${place}.s3.amazonaws.com/prod/${path}.json.gz`,
      signal
    );
    if (copy.isFine && copy.data) {
      return { form: readForm(copy.data), region };
    }
  } catch (error) {
    if (signal.aborted) {
      throw error;
    }
  }
  return { failure: "FALLBACK_DEFINITION_FAILURE" };
};
