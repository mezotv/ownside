import { readPair } from "./cookies.js";
import type { Cookies } from "./cookies.js";

const lifetime = 12 * 60 * 60 * 1000;
const past = new Date(0).toUTCString();
const parameter = /(?<start>^\?|&)_fs_preview=(?:true|false)(?<more>&|$)/u;

/** Take a parameter out of the address of the page. */
export const dropParameter = (pattern: RegExp) => {
  const { href, search } = location;
  const cleaned = search.replace(
    pattern,
    (_match, start: string, more: string) => (more ? start : "")
  );
  history.replaceState({}, "", href.replace(search, cleaned));
};

/** An address from Fullstory can ask for settings that are not published yet. */
export class Preview {
  readonly #cookies: Cookies;
  readonly #name: string;

  constructor(cookies: Cookies, organization: string) {
    this.#cookies = cookies;
    this.#name = `fs_preview_${organization}`;
  }

  get active() {
    const { cookie, stored } = readPair(this.#name, this.#name);
    return (
      location.search.includes("_fs_preview=true") || Boolean(cookie || stored)
    );
  }

  /** Remember the choice for the next pages and clean the address. */
  save() {
    const choice = /_fs_preview=(?<value>true|false)/u.exec(location.search);
    if (!choice) {
      return;
    }
    if (choice.groups?.value === "true") {
      const expires = new Date(Date.now() + lifetime).toUTCString();
      this.#cookies.write(this.#name, this.#name, "true", expires);
    } else {
      this.clear();
    }
    dropParameter(parameter);
  }

  clear() {
    this.#cookies.write(this.#name, this.#name, "", past);
  }
}
