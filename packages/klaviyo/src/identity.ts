import {
  cookieDomains,
  cookieEntries,
  writeCookie,
} from "@ownside/core/cookies";
import { readStorage, writeStorage } from "@ownside/core/storage";
import type { Fields, Value } from "@ownside/core/values";
import { isText, parseFields, textOf } from "@ownside/core/values";

import { decode, encode } from "./encoding.js";
import { companyOf, readLegacyIdentity } from "./visit.js";

const cookieName = "__kla_id";
const tokenKey = "_kx";
const longest = 3000;
const lifetime = 730 * 86_400_000;
const returning = 1800;

const identifying = [
  "$exchange_id",
  "id",
  "$email",
  "$id",
  "$kid",
  "$anonymous",
  "$phone_number",
  "email",
  "phone_number",
] as const;
export const contactFields = [
  "$email",
  "$phone_number",
  "email",
  "phone_number",
] as const;
const contacts = new Set<string>(contactFields);
const kept = new Set<string>(
  [...identifying, "klSessionId", "sscRefreshed"].filter(
    (name) => !contacts.has(name)
  )
);

export const seconds = () => Math.round(Date.now() / 1000);

const isMissing = (value: Value) =>
  value === undefined ||
  value === null ||
  ["", "null", "undefined"].includes(String(value));

/** Whether the fields name a person. */
export const identifies = (fields: Fields | null | undefined) =>
  !!fields && identifying.some((name) => !isMissing(fields[name]));

const readRaw = () => {
  const text = cookieEntries().find(([name]) => name === cookieName)?.[1] ?? "";
  try {
    return decodeURI(text);
  } catch {
    return text;
  }
};

/** The address that led to this tab, as far as the browser tells. */
const readReferrer = () => {
  try {
    return window.top?.document.referrer || document.referrer;
  } catch {
    return document.referrer;
  }
};

/** Klaviyo's visitor cookie, and what it stores next to it. */
export class Identity {
  clientId = "";
  domain: string | undefined;
  fields: Fields | null = null;
  /** Runs after each change of the stored identity. */
  onChange: (() => void) | undefined;

  load() {
    this.fields = null;
    this.clientId = "";
    const raw = readRaw();
    if (!raw) {
      writeStorage("sessionStorage", tokenKey, null);
      return;
    }
    if (encodeURIComponent(raw).length > longest) {
      this.clear();
      return;
    }
    const stored = parseFields(decode(raw));
    if (!stored) {
      return;
    }
    const { cid, ...fields } = stored;
    this.clientId = textOf(cid) ?? "";
    this.fields = fields;
    const older = isText(fields.$email) && parseFields(fields.$email);
    if (older) {
      this.save(readLegacyIdentity(older));
    }
  }

  get known() {
    return identifies(this.fields);
  }

  get exchangeId() {
    return textOf(this.fields?.$exchange_id);
  }

  get sessionId() {
    return textOf(this.fields?.klSessionId);
  }

  get refreshed() {
    return this.fields?.sscRefreshed === true;
  }

  /** Remember the identity. Only its identifiers reach the cookie, unless all is set. */
  save(fields: Fields, all = true) {
    const { _kx, ...identity } = fields;
    this.fields = identity;
    const stored = all
      ? identity
      : Object.fromEntries(
          Object.entries(identity).filter(([name]) => kept.has(name))
        );
    this.write({ ...(this.clientId && { cid: this.clientId }), ...stored });
    this.onChange?.();
  }

  private write(fields: Fields) {
    const value = encodeURI(encode(JSON.stringify(fields)));
    this.writeRaw(value, new Date(Date.now() + lifetime));
    const token = textOf(fields.$exchange_id);
    if (token) {
      writeStorage("sessionStorage", tokenKey, encode(token));
    }
  }

  private writeRaw(value: string, expires: Date) {
    const domain = this.domain ? `;domain=${this.domain}` : "";
    const secure = location.protocol === "https:" ? ";secure" : "";
    writeCookie(
      cookieName,
      value,
      `expires=${expires.toUTCString()};path=/${domain}${secure}`
    );
  }

  clear() {
    this.writeRaw("", new Date(0));
    writeStorage("sessionStorage", tokenKey, null);
    for (const key of ["$referrer", "$last_referrer"]) {
      writeStorage("localStorage", key, null);
    }
    this.fields = null;
    this.onChange?.();
  }

  /** Delete the cookie for every parent domain too. The page can name one that has not run yet. */
  forget() {
    const expired = `expires=${new Date(0).toUTCString()};path=/`;
    for (const domain of cookieDomains(location.hostname)) {
      writeCookie(cookieName, "", `${expired};domain=${domain}`);
    }
    this.clear();
  }

  /** Change one stored member, such as the session. */
  set(name: string, value: Value) {
    this.save({ ...this.fields, [name]: value });
  }

  remove(name: string) {
    const fields = { ...this.fields };
    Reflect.deleteProperty(fields, name);
    this.save(fields);
  }

  /** Whether new fields describe somebody other than the stored person. */
  conflicts(fields: Fields, company: string) {
    const current = this.fields;
    if (!current) {
      return false;
    }
    if (current.$id !== undefined) {
      if (fields.$id !== undefined && fields.$id !== current.$id) {
        return true;
      }
    } else if (
      current.$email &&
      fields.$email &&
      current.$email !== fields.$email
    ) {
      return true;
    }
    const issuer = companyOf(this.exchangeId ?? "");
    return issuer !== undefined && issuer !== company;
  }
}

/** The stored first and latest referrers. They accompany a new identity. */
export const readReferrers = () => {
  const first = parseFields(readStorage("localStorage", "$referrer"));
  const last = parseFields(readStorage("localStorage", "$last_referrer"));
  return {
    ...(first && { $referrer: first }),
    ...(last && { $last_referrer: last }),
  };
};

/** Keep the page that first led here, and the page that started this visit. */
export const saveReferrers = () => {
  const entry = JSON.stringify({
    first_page: location.href,
    ts: seconds(),
    value: readReferrer(),
  });
  if (!readReferrers().$referrer) {
    writeStorage("localStorage", "$referrer", entry);
  }
  const last = readReferrers().$last_referrer;
  if (!last || Number(last.ts) + returning < seconds()) {
    writeStorage("localStorage", "$last_referrer", entry);
  }
};
