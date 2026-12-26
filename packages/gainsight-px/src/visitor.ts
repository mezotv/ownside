import type { Fields } from "@ownside/core/values";

import type { Cookies } from "./cookies.js";
import type { GuideStore } from "./guide-store.js";
import type { Settings } from "./settings.js";
import { createId, isDesktopKey, isSameProduct, keyOfId } from "./text.js";

export const version = "0.61.20";
export const userCookie = "apt.uid";
export const sessionCookie = "apt.sid";
export const recordingCookie = "apt.srStarted";
const year = 31_536_000_000;
export const visitorType = { lead: 1, unknown: 0, user: 2 } as const;
type VisitorType = (typeof visitorType)[keyof typeof visitorType];

const emptyNames = new Set([
  "",
  "null",
  "undefined",
  "nan",
  "false",
  "[object object]",
]);
const isUnusable = (id: string | undefined) => {
  const text = id?.trim().toLowerCase() ?? "";
  return emptyNames.has(text) || text.startsWith("undefined-");
};
const isUsable = (cookie: string) => {
  const parts = cookie.split(".");
  return !isUnusable(parts[0]) && !(parts.length > 3 && isUnusable(parts[3]));
};

interface VisitorEvents {
  /** The cookie of the session was written, new or again. */
  onSaved: () => void;
  onStarted: () => void;
}
/** The visitor and the session, as the cookies `apt.uid` and `apt.sid` hold them. */
export class Visitor {
  /** The parameters that every request carries. */
  readonly facts: Fields;
  product: string;
  readonly #cookies: Cookies;
  readonly #settings: Settings;
  readonly #events: VisitorEvents;
  readonly #store: GuideStore;
  #isGuest = false;
  constructor(
    product: string,
    settings: Settings,
    cookies: Cookies,
    store: GuideStore,
    events: VisitorEvents
  ) {
    this.product = product;
    this.#settings = settings;
    this.#cookies = cookies;
    this.#events = events;
    this.#store = store;
    // PX writes its parameters in this order.
    this.facts = Object.fromEntries([
      ["p", product],
      ["sv", version],
      ["v", undefined],
    ]);
  }
  #parts() {
    const cookie = this.#cookies.get(userCookie);
    return cookie !== undefined && isUsable(cookie)
      ? cookie.split(".")
      : undefined;
  }
  /** Write the visitor cookie. The type of a visitor only rises. */
  #save(type: VisitorType, id?: string) {
    this.#cookies.removeDuplicates(userCookie);
    const parts = this.#parts();
    const comparesProducts =
      this.#settings.is("multipleProductsPerDomain") ||
      this.#settings.is("strictProductVerification");
    const isOwn =
      parts !== undefined &&
      (!comparesProducts ||
        isSameProduct(keyOfId(parts[0] ?? ""), this.product));
    const next =
      isOwn && id === undefined
        ? [
            parts[0] ?? "",
            parts[1] ?? "0",
            String(Math.max(type, Number(parts[2] ?? 0))),
            ...parts.slice(3),
          ]
        : [createId(this.product), "0", String(type), ...(id ? [id] : [])];
    this.#cookies.set(userCookie, next.join("."), year);
    [this.facts.v] = next;
  }
  #replace(type: VisitorType) {
    this.#cookies.set(
      userCookie,
      [createId(this.product), "0", String(type)].join("."),
      year
    );
  }
  #saveSession(id: string) {
    if (this.isDesktop) {
      this.facts.s = id;
      return;
    }
    this.#cookies.set(
      sessionCookie,
      id,
      this.#settings.number("sessionCookieTTL")
    );
    this.facts.s = id;
    this.#events.onSaved();
  }
  /** The visitor ID until PX knows the user, and then the ID that PX assigned. */
  get id() {
    const parts = this.#parts();
    return parts?.[3] ?? parts?.[0] ?? "";
  }
  get type() {
    return this.#parts()?.[2] ?? "0";
  }
  get isUser() {
    return this.type === "2";
  }
  get isStored() {
    return this.#parts() !== undefined;
  }
  /** Desktop apps report for themselves and keep their own sessions. */
  get isDesktop() {
    return isDesktopKey(this.product);
  }
  get sessionId() {
    const { s: session } = this.facts;
    return session;
  }
  #refreshIdentity() {
    this.facts.ai = this.id;
    this.facts.vt = this.type;
  }
  #ensureSession() {
    if (this.isDesktop) {
      // Requests still name the session, without a value.
      this.facts.s ??= undefined;
      return;
    }
    this.#cookies.removeDuplicates(sessionCookie);
    const current = this.#cookies.get(sessionCookie);
    const isOwn =
      current &&
      (!this.#settings.is("multipleProductsPerDomain") ||
        isSameProduct(keyOfId(current), this.product));
    if (isOwn) {
      this.facts.vt = this.type;
      this.facts.ai = this.id;
      this.#saveSession(current);
      return;
    }
    const id = createId(this.product);
    if (this.#settings.is("setSessionExternally")) {
      this.#saveSession(id);
    } else {
      this.#refreshIdentity();
      this.#saveSession(id);
      this.#events.onStarted();
      this.#store.forgetVisit();
    }
  }
  /** Leave the visitor to the page around this frame. */
  standBack() {
    this.#isGuest = true;
    delete this.facts.v;
  }
  start(product = this.product) {
    if (this.#isGuest) {
      return;
    }
    this.product = product;
    this.facts.p = product;
    const isExpired =
      this.#settings.is("clearIdentityOnSessionExpiry") &&
      !this.isDesktop &&
      this.#cookies.get(sessionCookie) === undefined;
    if (isExpired && (this.#parts()?.length ?? 0) > 3) {
      this.#cookies.remove(userCookie);
    }
    this.#save(visitorType.unknown);
    this.#ensureSession();
    [this.facts.v] = this.#parts() ?? [];
    this.#refreshIdentity();
  }
  /** Renew the session and read the current visitor before an event. */
  ensure() {
    if (this.#isGuest) {
      return;
    }
    this.#cookies.removeDuplicates(userCookie);
    const hasSession = this.isDesktop || this.#cookies.get(sessionCookie);
    if (!this.isStored || !hasSession) {
      this.start();
      return;
    }
    const [id = ""] = this.#parts() ?? [];
    if (
      this.#settings.is("strictProductVerification") &&
      !isSameProduct(keyOfId(id), this.product)
    ) {
      this.#replace(visitorType.unknown);
    }
    [this.facts.v] = this.#parts() ?? [];
    this.#ensureSession();
    this.#refreshIdentity();
  }
  raiseType(type: VisitorType) {
    this.#save(type);
    this.facts.vt = this.type;
  }
  /** Use the ID that PX assigned. Returns whether it differs from the current one. */
  assign(id: string | undefined, type: VisitorType) {
    const isBlank = isUnusable(id);
    const isChanged = isBlank || this.#parts()?.[3] !== id;
    if (isChanged) {
      this.#saveSession(createId(this.product));
      if (isBlank) {
        this.#replace(type);
        [this.facts.v] = this.#parts() ?? [];
      } else {
        this.#save(type, id);
      }
    }
    this.facts.ai = isBlank ? this.#parts()?.[0] : id;
    return isChanged;
  }
  useSession(id: string) {
    this.#saveSession(id);
    this.#refreshIdentity();
    this.#store.forgetVisit();
  }
  clear() {
    if (this.#isGuest) {
      return;
    }
    this.#cookies.remove(userCookie);
    this.#cookies.remove(sessionCookie);
    this.#cookies.remove(recordingCookie);
  }
}
