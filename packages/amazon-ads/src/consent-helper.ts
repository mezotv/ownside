import { cookieEntries, writeCookie } from "@ownside/core/cookies";
import {
  fieldsOf,
  isFields,
  isFlag,
  isText,
  parseFields,
  parseValue,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { AmazonConsentInput } from "./types.js";

export const consentCookie = "amzn_consent";
export const consentEvent = "amznConsentChange";
const lifetime = 28 * 86_400_000;
const statuses = new Set<Value>(["GRANTED", "DENIED"]);
const octet = /^(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/u;
const formattedKeys = [
  "geo",
  "amazonConsentFormat",
  "gpp",
  "tcf",
  "timestamp",
  "version",
];

const isAddress = (value: Value): value is string => {
  const parts = isText(value) ? value.split(".") : [];
  return parts.length === 4 && parts.every((part) => octet.test(part));
};
const isTime = (value: Value) => !Number.isNaN(Date.parse(String(value)));
const countryOf = (value: Value) => {
  if (!isText(value)) {
    throw new TypeError("Country code must be a string");
  }
  const code = value.trim().toUpperCase();
  if (!/^[A-Z]{2}$/u.test(code)) {
    throw new TypeError(`Country code must be two letters, received: ${value}`);
  }
  return code;
};
const requireThat = (valid: boolean, message: string) => {
  if (!valid) {
    throw new TypeError(message);
  }
};
const optional = (value: Value, valid: (value: Value) => boolean) =>
  value === undefined || valid(value);

const checks = {
  enableAdStorage: isFlag,
  enableUserData: isFlag,
  gpp: isText,
  ipAddress: isAddress,
  tcf: isText,
  version: (value: Value) => value === 1,
};
const format = (input: Fields): Fields => {
  for (const [name, valid] of Object.entries(checks)) {
    requireThat(optional(input[name], valid), `Invalid ${name}`);
  }
  if (input.countryCode !== undefined) {
    countryOf(input.countryCode);
  }
  requireThat(!input.timestamp || isTime(input.timestamp), "Invalid timestamp");
  return {
    amazonConsentFormat: {
      amznAdStorage: input.enableAdStorage ? "GRANTED" : "DENIED",
      amznUserData: input.enableUserData ? "GRANTED" : "DENIED",
    },
    geo: { countryCode: input.countryCode, ipAddress: input.ipAddress },
    gpp: input.gpp,
    tcf: input.tcf,
    timestamp: input.timestamp || new Date().toISOString(),
    version: "1",
  };
};
const verify = (consent: Fields) => {
  const { amazonConsentFormat, geo, gpp, tcf, timestamp, version } = consent;
  const { countryCode, ipAddress } = fieldsOf(geo);
  const { amznAdStorage, amznUserData } = fieldsOf(amazonConsentFormat);
  requireThat(
    Boolean(geo ?? amazonConsentFormat),
    "Either geo or amazonConsentFormat must be provided"
  );
  requireThat(optional(ipAddress, isAddress), "Invalid ipAddress");
  requireThat(
    !countryCode || (isText(countryCode) && countryCode.length === 2),
    "Invalid countryCode"
  );
  for (const status of [amznAdStorage, amznUserData]) {
    requireThat(!status || statuses.has(status), "Invalid consent status");
  }
  requireThat(optional(gpp, isText), "Invalid gpp");
  requireThat(optional(tcf, isText), "Invalid tcf");
  requireThat(isTime(timestamp), "Invalid timestamp");
  requireThat(version === "1", "Invalid version");
};

/** Copy members in a fixed order, which is part of the text that Amazon stores. */
export const ordered = (source: Fields, names: string[]): Fields =>
  Object.fromEntries(names.map((name) => [name, source[name]]));

/** Store consent for other Amazon tags on the site and tell those on this page. */
const store = (consent: Fields) => {
  const { geo } = consent;
  const place = isFields(geo)
    ? ordered(geo, ["ipAddress", "countryCode"])
    : geo;
  const record = ordered({ ...consent, geo: place }, formattedKeys);
  const expires = new Date(Date.now() + lifetime).toUTCString();
  writeCookie(
    consentCookie,
    encodeURIComponent(JSON.stringify(record)),
    `expires=${expires}; path=/; SameSite=Strict; Secure`
  );
  window.dispatchEvent(
    new CustomEvent(consentEvent, { detail: { consent: record } })
  );
  return record;
};

/** Read the stored consent, or undefined if there is none. */
export const storedConsent = () => {
  const text = cookieEntries().find(([name]) => name === consentCookie)?.[1];
  try {
    return text ? parseFields(decodeURIComponent(text)) : undefined;
  } catch {
    // The cookie holds malformed percent encoding.
  }
};

/** Validate and store an Amazon Consent Signal. Invalid input changes nothing. */
export const sendConsent = (
  input: AmazonConsentInput | Fields | string
): Fields | null => {
  try {
    const data = parseValue(
      Object(input) === input ? JSON.stringify(input) : String(input)
    );
    if (!isFields(data)) {
      throw new TypeError("Input must be a JSON string or an object");
    }
    const formatted = formattedKeys.every((key) => key in data);
    const consent = formatted ? data : format(data);
    verify(consent);
    return store(consent);
  } catch (error) {
    console.error("Invalid Amazon consent:", error);
    return null;
  }
};

/** Collects consent fields one by one. Every setter rejects an invalid value. */
export class ConsentBuilder {
  private readonly data: Fields = {};

  private set(
    name: keyof AmazonConsentInput,
    value: Value,
    valid: (value: Value) => boolean
  ) {
    requireThat(valid(value), `Invalid ${name}`);
    this.data[name] = value;
    return this;
  }
  setIpAddress(value: string) {
    return this.set("ipAddress", value, isAddress);
  }
  setCountryCode(value: string) {
    return this.set("countryCode", countryOf(value), isText);
  }
  setEnableAdStorage(value: boolean) {
    return this.set("enableAdStorage", value, isFlag);
  }
  setEnableUserData(value: boolean) {
    return this.set("enableUserData", value, isFlag);
  }
  setGpp(value: string) {
    return this.set("gpp", value, isText);
  }
  setTcf(value: string) {
    return this.set("tcf", value, isText);
  }
  setVersion(value: 1) {
    return this.set("version", value, checks.version);
  }
  setTimestamp(value: string) {
    return this.set("timestamp", value, (text) => isText(text) && isTime(text));
  }
  build() {
    return sendConsent(this.data);
  }
}

export interface AmazonConsentFunction {
  (): ConsentBuilder;
  (input: AmazonConsentInput | Fields | string): Fields | null;
}
function amznConsent(): ConsentBuilder;
function amznConsent(
  input: AmazonConsentInput | Fields | string
): Fields | null;
function amznConsent(input?: AmazonConsentInput | Fields | string) {
  if (input === undefined) {
    return new ConsentBuilder();
  }
  return sendConsent(input);
}

/** Deny storage until the page says otherwise, then return the `amznConsent` function. */
export const consentFunction = (): AmazonConsentFunction => {
  const current = storedConsent();
  const usable = ["amazonConsentFormat", "timestamp", "version"];
  if (!current || !usable.every((key) => key in current)) {
    store({
      amazonConsentFormat: { amznAdStorage: "DENIED", amznUserData: "DENIED" },
      geo: { countryCode: "", ipAddress: "" },
      gpp: "",
      tcf: "",
      timestamp: "",
      version: "1",
    });
  }
  return amznConsent;
};
