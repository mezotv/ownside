import { cookieEntries, writeCookie } from "@ownside/core/cookies";
import { readStorage, writeStorage } from "@ownside/core/storage";

const local = /^(?:localhost|127\.0\.0\.1|(?:\d{1,3}\.){3}\d{1,3})$/u;
const past = "Thu, 01 Jan 1970 00:00:01 GMT";

export interface CookieProblem {
  store: "cookie" | "local";
  name: string;
  value: string;
}

/** Both copies of a value. */
export const readPair = (name: string, key: string) => ({
  cookie: cookieEntries().find(([entry]) => entry === name)?.[1],
  stored: readStorage("localStorage", key) ?? undefined,
});

/** A value that lives in a cookie and, in case the cookie is lost, in localStorage. */
export class Cookies {
  #domain: string | undefined;
  readonly #report: (problems: CookieProblem[]) => void;

  constructor(report: (problems: CookieProblem[]) => void) {
    this.#report = report;
  }

  /** Nothing is written until the server has named the domain. */
  setDomain(domain: string) {
    this.#domain = local.test(domain) ? "" : domain;
  }

  write(name: string, key: string, value: string, expires: string) {
    if (this.#domain === undefined) {
      return;
    }
    this.set(name, value, expires);
    writeStorage("localStorage", key, value);
    const written = readPair(name, key);
    const problems: CookieProblem[] = [];
    if (written.cookie !== value) {
      problems.push({ name, store: "cookie", value });
    }
    if (written.stored !== value) {
      problems.push({ name: key, store: "local", value });
    }
    if (problems.length > 0) {
      this.#report(problems);
    }
  }

  set(name: string, value: string, expires?: string) {
    writeCookie(name, value, this.#attributes(expires, "Strict"));
    if (!document.cookie.includes(value)) {
      writeCookie(name, value, this.#attributes(expires, "None"));
    }
  }

  clear(name: string, key = name) {
    if (cookieEntries().some(([entry]) => entry === name)) {
      writeCookie(name, "", this.#attributes(past, "Strict"));
    }
    writeStorage("localStorage", key, null);
  }

  #attributes(expires: string | undefined, sameSite: string) {
    return [
      this.#domain && `domain=.${encodeURIComponent(this.#domain)}`,
      expires && `Expires=${expires}`,
      "path=/",
      `SameSite=${sameSite}`,
      location.protocol === "https:" && "Secure",
    ]
      .filter(Boolean)
      .join(";");
  }
}
