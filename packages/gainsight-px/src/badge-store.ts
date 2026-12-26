import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf, parseFields } from "@ownside/core/values";

const key = "px.badge";
export const forgetBadges = () => window.localStorage.removeItem(key);
export const badgeIdOf = (item: Fields) => fieldsOf(item.badgeSettings).id;

/** Keeps the badges of a session, so that later pages show them at once. */
export class BadgeStore {
  readonly #session: () => Value;
  constructor(session: () => Value) {
    this.#session = session;
  }
  read(): Fields[] {
    const { bgl, sid } = parseFields(window.localStorage.getItem(key)) ?? {};
    return sid === this.#session()
      ? listOf(bgl).map((item) => fieldsOf(item))
      : [];
  }
  write(items: Fields[]) {
    const kept = Object.fromEntries([
      ["bgl", items],
      ["sid", this.#session()],
    ]);
    window.localStorage.setItem(key, JSON.stringify(kept));
  }
  add(items: Fields[]) {
    this.write([...this.read(), ...items]);
  }
  /** Note that people saw a badge. Returns whether that is new. */
  view(id: Value) {
    const items = this.read();
    const item = items.find((other) => badgeIdOf(other) === id);
    if (!item || item.wasViewed) {
      return false;
    }
    const others = items.filter((other) => badgeIdOf(other) !== id);
    this.write([...others, { ...item, wasViewed: true }]);
    return true;
  }
}
