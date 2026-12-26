import type { Value } from "@ownside/core/values";
import {
  fieldsOf,
  isText,
  listOf,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";

import { seconds } from "../identity.js";
import type { Identity } from "../identity.js";
import { readReply } from "../replies.js";

/** The forms that Klaviyo allows for the groups of this profile. */
export interface Membership {
  expirations: ReadonlyMap<string, number>;
  forms: ReadonlySet<string>;
  tokens: ReadonlyMap<string, string>;
}

export const readMembership = async (
  signal: AbortSignal,
  company: string,
  identity: Identity
): Promise<Membership> => {
  const { fields } = identity;
  const data = btoa(
    JSON.stringify({
      anonymous_id: fields?.$anonymous,
      company_id: company,
      email: fields?.$email,
      exchange_id: identity.exchangeId,
      id: fields?.$id,
      phone_number: fields?.$phone_number,
    })
  );
  const query = new URLSearchParams({ data });
  const none = {
    expirations: new Map(),
    forms: new Set<string>(),
    tokens: new Map(),
  };
  try {
    const response = await fetch(
      `https://a.klaviyo.com/forms/api/v4/groups-targeting?${query.toString()}`,
      { signal }
    );
    const reply = parseFields(await readReply(response)) ?? {};
    const expirations = Object.entries(fieldsOf(reply.formExpirations));
    const tokens = Object.entries(fieldsOf(reply.formQualificationTokens));
    return {
      expirations: new Map(
        expirations.map(([id, time]) => [id, numberOf(time) ?? 0])
      ),
      forms: new Set(listOf(reply.formIds).filter((id) => isText(id))),
      tokens: new Map(tokens.map(([id, token]) => [id, textOf(token) ?? ""])),
    };
  } catch {
    return none;
  }
};

/** Klaviyo answers which forms fit a profile. An unknown visitor has no groups. */
export const inGroups = (
  membership: Membership | undefined,
  value: Value,
  known: boolean,
  formId: string
) => {
  if (!known) {
    const { blacklist, whitelist } = fieldsOf(value);
    return listOf(blacklist).length > 0 && listOf(whitelist).length === 0;
  }
  const expires = membership?.expirations.get(formId);
  return (
    !!membership?.forms.has(formId) &&
    (expires === undefined || expires > seconds())
  );
};

/** The server applies a named channel. Without one, a known visitor is enough. */
export const inChannel = (
  membership: Membership | undefined,
  value: Value,
  known: boolean,
  formId: string
) => {
  const { channel, profile } = fieldsOf(value);
  return (
    profile !== true || (known && (!channel || !!membership?.forms.has(formId)))
  );
};
