import type { Fields, Value } from "@ownside/core/values";
import { isPresent } from "@ownside/core/values";

const prefix = "apt_dch_";
const names = [
  "access_token",
  "authorization",
  "expires_at",
  "search_key",
  "search_app_id",
  "search_index",
  "search_sources",
  "search_valid_until",
  "search_kc_id",
  "is_guest",
  "guest_login",
  "community_url",
] as const;
type MemberKey = (typeof names)[number];
const second = 1000;

/** What the search of the content hub needs. */
export interface HubKey {
  appId: string;
  index: string;
  key: string;
}

/** The login of a visitor. It lasts as long as the tab. */
export class MemberStore {
  /** Used while the page has no session storage. */
  readonly #memory = new Map<string, string>();
  #isBlocked = false;
  get(name: MemberKey) {
    if (!this.#isBlocked) {
      try {
        return sessionStorage.getItem(prefix + name) ?? undefined;
      } catch {
        this.#isBlocked = true;
      }
    }
    return this.#memory.get(name);
  }
  set(name: MemberKey, value: Value) {
    const text = String(value);
    if (!this.#isBlocked) {
      try {
        sessionStorage.setItem(prefix + name, text);
        return;
      } catch {
        this.#isBlocked = true;
      }
    }
    this.#memory.set(name, text);
  }
  erase() {
    this.#memory.clear();
    if (this.#isBlocked) {
      return;
    }
    try {
      for (const name of names) {
        sessionStorage.removeItem(prefix + name);
      }
    } catch {
      this.#isBlocked = true;
    }
  }
  /** How long the token is still good for, in milliseconds. */
  get remaining() {
    return Math.max(Number(this.get("expires_at") ?? 0) - Date.now(), 0);
  }
  get token() {
    return this.remaining > 0 ? this.get("access_token") : undefined;
  }
  get authorization() {
    return this.token && this.get("authorization");
  }
  /** Whether the login was made without an identity. */
  get isGuestLogin() {
    return this.get("guest_login") === "true";
  }
  /** The time at which the key for the search ends. */
  get searchEnd() {
    const seconds = this.token && this.get("search_valid_until");
    return seconds ? Number(seconds) * second : undefined;
  }
  saveLogin(answer: Fields, isGuestLogin: boolean) {
    const { access_token: token, community_url: community } = answer;
    this.set("access_token", token);
    this.set("authorization", `Bearer ${String(token)}`);
    this.set("expires_at", Date.now() + Number(answer.expires_in) * second);
    this.set("guest_login", isGuestLogin);
    if (isPresent(answer.is_guest)) {
      this.set("is_guest", answer.is_guest);
    }
    if (community) {
      this.set("community_url", community);
    }
  }
  saveSearch(answer: Fields, center: string) {
    this.set("search_key", answer.token);
    this.set("search_kc_id", center);
    const facts = [
      ["search_app_id", answer.client_id],
      ["search_index", answer.index_name],
      [
        "search_sources",
        answer.data_sources && JSON.stringify(answer.data_sources),
      ],
      ["search_valid_until", answer.valid_until],
    ] as const;
    for (const [name, value] of facts) {
      if (value) {
        this.set(name, value);
      }
    }
  }
  /** What a search in this knowledge center needs, once it is known. */
  searchOf(center: string | undefined): HubKey | undefined {
    const key = this.get("search_key");
    if (
      !key ||
      !this.token ||
      (center && this.get("search_kc_id") !== center)
    ) {
      return;
    }
    return {
      appId: this.get("search_app_id") ?? "",
      index: this.get("search_index") ?? "",
      key,
    };
  }
}
