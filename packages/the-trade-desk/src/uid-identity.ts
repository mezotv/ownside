import { readCookie, writeCookie } from "@ownside/core/cookies";
import { readStorage, writeStorage } from "@ownside/core/storage";
import {
  compact,
  isFields,
  isNumber,
  isText,
  parseFields,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

export interface UidIdentity extends Fields {
  advertising_token: string;
  identity_expires: number;
  refresh_expires: number;
  refresh_from: number;
  refresh_response_key?: string;
  refresh_token: string;
}
export interface UidOptout extends Fields {
  identity_expires: number;
  refresh_expires: number;
  status: "optout";
}
export type StoredIdentity = UidIdentity | UidOptout;

export interface StorageOptions {
  baseUrl?: string;
  cookieDomain?: string;
  cookiePath?: string;
  refreshRetryPeriod?: number;
  /** Keep the identity in a cookie. The default is local storage. */
  useCookie?: boolean;
}

export interface UidProduct {
  baseUrl: string;
  cookie: string;
  name: "EUID" | "UID2";
  storage: string;
}
export const uid2: UidProduct = {
  baseUrl: "https://prod.uidapi.com",
  cookie: "__uid_2",
  name: "UID2",
  storage: "UID2-sdk-identity",
};
export const euid: UidProduct = {
  baseUrl: "https://prod.euid.eu",
  cookie: "__euid",
  name: "EUID",
  storage: "EUID-sdk-identity",
};

/** Identity requests carry tokens, so they need an encrypted connection. */
export const isSecureAddress = (address: string) =>
  URL.canParse(address) && new URL(address).protocol === "https:";

const optoutPeriod = 259_200_000;
const legacyRefresh = 604_800_000;
const legacyIdentity = 14_400_000;

export const isOptout = (value: Value): value is UidOptout =>
  isFields(value) && value.status === "optout";
export const isIdentity = (value: Value): value is UidIdentity =>
  isFields(value) &&
  isText(value.advertising_token) &&
  isText(value.refresh_token) &&
  isNumber(value.identity_expires) &&
  isNumber(value.refresh_from) &&
  isNumber(value.refresh_expires);

const parse = (text: string | null | undefined) => {
  const value = parseFields(text);
  return isIdentity(value) || isOptout(value) ? value : undefined;
};

const cookieScope = ({ cookieDomain, cookiePath = "/" }: StorageOptions) =>
  `path=${cookiePath}${cookieDomain ? `;domain=${cookieDomain}` : ""}`;
const clearCookie = (name: string, options: StorageOptions) =>
  writeCookie(name, "", `${cookieScope(options)};max-age=0`);

/** Read an identity without starting the client. */
export const peek = (product: UidProduct) =>
  parse(readCookie(product.cookie)) ??
  parse(readStorage("localStorage", product.storage));

/** Keep an identity and the settings that belong to it for the next page. */
export class IdentityStore {
  options: StorageOptions;
  private readonly product: UidProduct;
  constructor(product: UidProduct, options: StorageOptions) {
    this.product = product;
    this.options = options;
  }
  private fromCookie(): StoredIdentity | undefined {
    const text = readCookie(this.product.cookie);
    const current = parse(text);
    const saved = parseFields(text);
    if (current || !saved?.advertising_token || !saved.refresh_token) {
      return current;
    }
    // Version 1 of the SDK stored the two tokens without their lifetimes.
    const now = Date.now();
    const migrated = {
      identity_expires: now + legacyIdentity,
      refresh_expires: now + legacyRefresh,
      refresh_from: now,
      ...saved,
    };
    if (isIdentity(migrated)) {
      this.toCookie(migrated);
      return migrated;
    }
  }
  private toCookie(identity: StoredIdentity) {
    writeCookie(
      this.product.cookie,
      encodeURIComponent(JSON.stringify(identity)),
      `${cookieScope(this.options)};expires=${new Date(identity.refresh_expires).toUTCString()}`
    );
  }
  load() {
    return (
      this.fromCookie() ??
      parse(readStorage("localStorage", this.product.storage))
    );
  }
  /** Prefer the identity that lasts longer when both places have one. */
  loadNewest() {
    const local = parse(readStorage("localStorage", this.product.storage));
    const cookie = this.fromCookie();
    return cookie &&
      (!local || cookie.identity_expires > local.identity_expires)
      ? cookie
      : local;
  }
  save(identity: StoredIdentity) {
    if (this.options.useCookie) {
      this.toCookie(identity);
      return;
    }
    const text = JSON.stringify(identity);
    if (writeStorage("localStorage", this.product.storage, text)) {
      clearCookie(this.product.cookie, this.options);
    }
  }
  saveOptout() {
    const expires = Date.now() + optoutPeriod;
    this.save({
      identity_expires: expires,
      refresh_expires: expires,
      status: "optout",
    });
  }
  clear() {
    clearCookie(this.product.cookie, this.options);
    writeStorage("localStorage", this.product.storage, null);
  }

  saveOptions() {
    const { baseUrl, cookieDomain, cookiePath, refreshRetryPeriod, useCookie } =
      this.options;
    const text = JSON.stringify(
      compact({
        baseUrl,
        cookieDomain,
        cookiePath,
        refreshRetryPeriod,
        useCookie,
      })
    );
    if (useCookie) {
      const name = `${this.product.cookie}_config`;
      writeCookie(name, encodeURIComponent(text), cookieScope(this.options));
    } else {
      writeStorage("localStorage", `${this.product.storage}_config`, text);
    }
  }
  clearOptions() {
    if (this.options.useCookie) {
      clearCookie(`${this.product.cookie}_config`, this.options);
    } else {
      writeStorage("localStorage", `${this.product.storage}_config`, null);
    }
  }
}

/** Read the settings of an earlier page. They let the client start by itself. */
export const savedOptions = (
  product: UidProduct
): StorageOptions | undefined => {
  const saved =
    parseFields(readCookie(`${product.cookie}_config`)) ??
    parseFields(readStorage("localStorage", `${product.storage}_config`));
  if (!saved) {
    return;
  }
  const { baseUrl, cookieDomain, cookiePath, refreshRetryPeriod, useCookie } =
    saved;
  const options: StorageOptions = {};
  if (isText(baseUrl) && isSecureAddress(baseUrl)) {
    options.baseUrl = baseUrl;
  }
  if (isText(cookieDomain)) {
    options.cookieDomain = cookieDomain;
  }
  if (isText(cookiePath)) {
    options.cookiePath = cookiePath;
  }
  if (isNumber(refreshRetryPeriod)) {
    options.refreshRetryPeriod = refreshRetryPeriod;
  }
  if (useCookie === true) {
    options.useCookie = true;
  }
  return options;
};

/** Delete the identity and settings that an earlier page saved. */
export const forgetSaved = (product: UidProduct) => {
  const options = savedOptions(product) ?? {};
  for (const name of [product.cookie, `${product.cookie}_config`]) {
    if (readCookie(name) !== undefined) {
      clearCookie(name, options);
    }
  }
  for (const name of [product.storage, `${product.storage}_config`]) {
    writeStorage("localStorage", name, null);
  }
};
