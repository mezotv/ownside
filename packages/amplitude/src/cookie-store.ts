import { cookieEntries, writeCookie } from "@ownside/core/cookies";
import { fieldsOf, parseValue, textOf } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import type { Store } from "./stores.js";

export interface CookieScope {
  domain?: string | undefined;
  /** Days until the cookie expires. 0 keeps it for the browser session. */
  expiration?: number | undefined;
  sameSite?: "Lax" | "None" | "Strict" | undefined;
  secure?: boolean | undefined;
}
interface StoredCookie {
  domain?: string | null;
  value?: string;
}
interface CookieHost {
  cookieStore?: { getAll: (name: string) => Promise<StoredCookie[]> };
}
const day = 86_400_000;

const decoded = (text: string) => {
  for (const read of [atob, (raw: string) => atob(decodeURIComponent(raw))]) {
    try {
      return decodeURIComponent(read(text));
    } catch {
      // Some servers encode cookies a second time.
    }
  }
};
export const decodeCookie = (raw: string | undefined): Value =>
  raw ? parseValue(decoded(raw)) : undefined;

const bare = (domain: string) => domain.replace(/^\./u, "").toLowerCase();
const isSameDomain = (
  first: string | null | undefined,
  second: string | undefined
) => {
  if (first === "" && second === "") {
    return true;
  }
  return Boolean(first && second && bare(first) === bare(second));
};

const save = (name: string, value: Value, scope: CookieScope) => {
  const { domain, expiration = 0, sameSite, secure } = scope;
  const days = value === null ? -1 : expiration;
  const attributes = [
    ...(days
      ? [`expires=${new Date(Date.now() + days * day).toUTCString()}`]
      : []),
    "path=/",
    ...(domain ? [`domain=${domain}`] : []),
    ...(secure ? ["Secure"] : []),
    ...(sameSite ? [`SameSite=${sameSite}`] : []),
  ];
  try {
    const text = btoa(encodeURIComponent(JSON.stringify(value)));
    writeCookie(name, text, attributes.join("; "));
  } catch (error) {
    console.error(
      `Amplitude Logger [Error]: Failed to set cookie for key: ${name}. Error: ${String(error)}`
    );
  }
};

/** Other tabs use the same names for their tests, so take turns. */
const exclusively = async (name: string, work: () => boolean) => {
  try {
    return await navigator.locks.request(
      `com.amplitude:cookie-lock:${name}`,
      work
    );
  } catch {
    return work();
  }
};
const canWrite = (name: string, scope: CookieScope) =>
  exclusively(name, () => {
    const value = String(Date.now());
    save(name, value, scope);
    const isStored = cookieEntries().some(
      ([key, raw]) => key === name && decodeCookie(raw) === value
    );
    save(name, null, scope);
    return isStored;
  });

const keepAll = () => Promise.resolve();
/** Values in cookies, encoded the way Amplitude's other libraries read them. */
export class CookieStore implements Store {
  /** Cookies of other tools share the jar, so there is no bulk removal. */
  readonly reset = keepAll;
  readonly scope: CookieScope;
  constructor(scope: CookieScope = {}) {
    this.scope = scope;
  }
  async get(key: string) {
    return decodeCookie(await this.getRaw(key));
  }
  async getRaw(key: string) {
    const host: CookieHost = globalThis;
    try {
      const cookies = (await host.cookieStore?.getAll(key)) ?? [];
      const match = cookies.find(({ domain }) =>
        isSameDomain(domain, this.scope.domain)
      );
      if (match) {
        return match.value;
      }
    } catch {
      // Fall back to the synchronous list, which has no domains.
    }
    return this.#readSync(key);
  }
  isEnabled() {
    return canWrite("AMP_TEST", this.scope);
  }
  remove(key: string) {
    return this.set(key, null);
  }
  set(key: string, value: Value) {
    save(key, value, this.scope);
    return Promise.resolve();
  }

  /** A cookie of a parent domain can have the same name. Prefer the one that names our domain. */
  #readSync(key: string) {
    const values = cookieEntries()
      .filter(([name]) => name === key)
      .map(([, value]) => value);
    const own = values.find((value) =>
      isSameDomain(
        textOf(fieldsOf(decodeCookie(value)).cookieDomain),
        this.scope.domain
      )
    );
    return (values.length > 1 ? own : undefined) ?? values[0];
  }
}

/** Find the widest domain that accepts a cookie, with a leading dot. */
export const findCookieDomain = async (isSharedSuffix: boolean) => {
  const labels = location.hostname.split(".");
  if (labels.length === 1 || !(await canWrite("AMP_TEST", {}))) {
    return "";
  }
  const search = async (start: number): Promise<string> => {
    if (start < 0) {
      return "";
    }
    const domain = `.${labels.slice(start).join(".")}`;
    return (await canWrite("AMP_TLDTEST", { domain }))
      ? domain
      : await search(start - 1);
  };
  return await search(labels.length - (isSharedSuffix ? 3 : 2));
};
