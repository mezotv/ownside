import { hashUnlessDigest, isSha256 } from "@ownside/core/crypto";
import {
  fieldsOf,
  isFields,
  isNumber,
  isText,
  parseValue,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { ordered } from "./consent-helper.js";
import type { ConsentRecord } from "./consent-record.js";
import { dropCookie, hasCookie, putCookie } from "./cookies.js";
import type { HashedRecord, TokenRequest } from "./types.js";

export const tokenCookie = "aatToken";
const refusedCookie = "AMZN-NoCookieConsent";
const endpoint = "https://tk.amazon-adsystem.com/envelope";
const defaultLifetime = 9600;

/** Digits with a country code. Numbers without one are taken as North American. */
const phoneDigits = (text: string) => {
  const dialed = text.replaceAll(/[^\d+]/gu, "").replace(/^00/u, "+");
  if (dialed.startsWith("+")) {
    return dialed.slice(1);
  }
  return dialed.startsWith("1") ? dialed : `1${dialed}`;
};
/** Hash a contact detail, unless all of it is a SHA-256 digest already. */
const hashedRecord = async (
  type: HashedRecord["type"],
  value: string
): Promise<HashedRecord> => {
  const text = value.trim().toLowerCase();
  const plainPhone = type === "phonenumber" && !isSha256(text);
  const record = await hashUnlessDigest(plainPhone ? phoneDigits(text) : text);
  return { record, type };
};

// The JSON text lists members in this order.
const order = [
  "gdpr",
  "gdprConsent",
  "hashedRecords",
  "ttl",
  "amazonConsentString",
];
const requestBody = async (request: TokenRequest) => {
  const { consentString, gdpr, hashedRecords, ttl } = request;
  if (!hashedRecords?.length) {
    throw new TypeError("Amazon user data needs at least one hashed record");
  }
  // The page can pass records itself, so nothing guarantees that they are hashed.
  const safeRecords = await Promise.all(
    hashedRecords.map(({ record, type }) => hashedRecord(type, String(record)))
  );
  const members: Fields = {
    amazonConsentString: consentString,
    gdpr: gdpr ? Number(gdpr.enabled) : undefined,
    gdprConsent: gdpr?.consent ?? undefined,
    hashedRecords: safeRecords.map((entry) =>
      ordered({ ...entry }, ["type", "record"])
    ),
    ttl: ttl ?? undefined,
  };
  return JSON.stringify(ordered(members, order));
};
const requestToken = async (signal: AbortSignal, request: TokenRequest) => {
  const body = await requestBody(request);
  const response = await fetch(endpoint, {
    body,
    cache: "no-cache",
    credentials: "omit",
    headers: { "Content-Type": "application/json" },
    method: "POST",
    mode: "cors",
    referrerPolicy: "no-referrer-when-downgrade",
    signal,
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(text);
  }
  return fieldsOf(parseValue(text));
};

/** Store a match token, or the server's refusal, unless one is stored already. */
export const renewToken = async (
  signal: AbortSignal,
  request: TokenRequest
): Promise<Fields | "no-op"> => {
  if (signal.aborted || hasCookie(tokenCookie) || hasCookie(refusedCookie)) {
    return "no-op";
  }
  try {
    const reply = await requestToken(signal, request);
    if (!signal.aborted) {
      const token = String(reply.AIPToken);
      const { cookieExpiry } = reply;
      putCookie(
        token ? tokenCookie : refusedCookie,
        token,
        isNumber(cookieExpiry) ? cookieExpiry : String(cookieExpiry)
      );
      return reply;
    }
  } catch (error) {
    if (!signal.aborted) {
      console.error("Amazon user data failed:", error);
    }
  }
  return "no-op";
};
export const deleteToken = () => {
  for (const name of [tokenCookie, refusedCookie]) {
    if (hasCookie(name)) {
      dropCookie(name);
    }
  }
};
export const updateToken = (signal: AbortSignal, request: TokenRequest) => {
  deleteToken();
  return renewToken(signal, request);
};

const records = async (data: Fields) => {
  const list: HashedRecord[] = [];
  const email = textOf(data.email);
  if (email) {
    list.push(await hashedRecord("email", email));
  }
  const phone = textOf(data.phonenumber);
  if (phone) {
    list.push(await hashedRecord("phonenumber", phone));
  }
  return list;
};
const gdprOf = (value: Value) => {
  const { consent, enabled } = fieldsOf(value);
  return isFields(value)
    ? { consent: textOf(consent), enabled: Boolean(enabled) }
    : { consent: "", enabled: false };
};

/** Exchange hashed contact details for a match token that later events carry. */
export const identify = async (
  signal: AbortSignal,
  data: Fields,
  consent: ConsentRecord
) => {
  const hashedRecords = await records(data);
  if (signal.aborted || hashedRecords.length === 0) {
    return;
  }
  const request: TokenRequest = {
    gdpr: gdprOf(data.gdpr),
    hashedRecords,
    ttl: isNumber(data.ttl) && data.ttl ? data.ttl : defaultLifetime,
  };
  const { forUserData, tcf } = consent;
  if (forUserData) {
    request.consentString = forUserData;
    if (tcf && isText(tcf) && request.gdpr?.consent === "") {
      request.gdpr = { consent: tcf, enabled: true };
    }
  }
  await updateToken(signal, request);
};
