import { hashIdentifier } from "./uid-crypto.js";
import {
  isBase64Hash,
  isNormalizedPhone,
  normalizeEmail,
} from "./uid-identifiers.js";
import { IdentityStore, isIdentity, isOptout, peek } from "./uid-identity.js";
import type {
  StoredIdentity,
  StorageOptions,
  UidIdentity,
  UidProduct,
} from "./uid-identity.js";
import { Operator } from "./uid-operator.js";
import type { UidKeys } from "./uid-operator.js";

export type UidEvent =
  | "IdentityUpdated"
  | "InitCompleted"
  | "OptoutReceived"
  | "SdkLoaded";
export type UidCallback = (
  event: UidEvent,
  payload: { identity?: UidIdentity | null }
) => void;
export interface UidStatusReport {
  advertising_token: string | undefined;
  advertisingToken: string | undefined;
  status: number;
  statusText: string;
}
export interface UidInitOptions extends StorageOptions {
  /** Receives every change of the identity's status. */
  callback?: (report: UidStatusReport) => void;
  identity?: StoredIdentity;
}

export const identityStatus = {
  ESTABLISHED: 0,
  EXPIRED: 100,
  INVALID: -2,
  NO_IDENTITY: -1,
  OPTOUT: -4,
  REFRESHED: 1,
  REFRESH_EXPIRED: -3,
} as const;

export const uidVersion = "4.0.1";
const defaultRetry = 5000;
const past = (time: number) => time <= Date.now();

interface Verdict {
  identity: StoredIdentity | null;
  status: number;
  text: string;
}
const failed = (status: number, text: string): Verdict => ({
  identity: null,
  status,
  text,
});
interface Waiting {
  reject: (error: Error) => void;
  resolve: (token: string) => void;
}

const tell = (
  receive: UidCallback,
  ...[event, payload]: Parameters<UidCallback>
) => {
  try {
    receive(event, payload);
  } catch (error) {
    globalThis.reportError?.(error);
  }
};

/** The UID2 or EUID client that pages know as `__uid2` or `__euid`. */
export class UidClient {
  readonly callbacks: UidCallback[];
  private closed = false;
  private current: StoredIdentity | null | undefined;
  private initialized = false;
  private loaded = false;
  private readonly operator: Operator;
  private readonly product: UidProduct;
  private readonly reports: NonNullable<UidInitOptions["callback"]>[] = [];
  private retry = defaultRetry;
  private settled = false;
  private store: IdentityStore;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private waiting: Waiting[] = [];

  constructor(product: UidProduct, callbacks: UidCallback[] = []) {
    this.product = product;
    this.store = new IdentityStore(product, {});
    this.operator = new Operator(
      product.baseUrl,
      `${product.name.toLowerCase()}-sdk-${uidVersion}`
    );
    this.callbacks = callbacks;
    callbacks.push = (...added) => {
      for (const callback of added) {
        if (this.loaded) {
          tell(callback, "SdkLoaded", {});
        }
        if (this.initialized) {
          tell(callback, "InitCompleted", {
            identity: this.getIdentity(),
          });
        }
      }
      return Array.prototype.push.apply(callbacks, added);
    };
  }
  private notify(event: UidEvent) {
    const identity = this.getIdentity();
    const settles = event === "InitCompleted" || event === "IdentityUpdated";
    this.settled ||= event === "InitCompleted";
    if (settles && !this.operator.busy) {
      for (const { reject, resolve } of this.waiting.splice(0)) {
        if (identity) {
          resolve(identity.advertising_token);
        } else {
          reject(new Error("No identity available."));
        }
      }
    }
    if (this.loaded) {
      const snapshot = [...this.callbacks];
      for (const callback of snapshot) {
        tell(callback, event, { identity });
      }
    }
  }
  /** Tell the page that the client is available. */
  start(options?: UidInitOptions) {
    if (this.closed) {
      return;
    }
    this.loaded = true;
    this.notify("SdkLoaded");
    if (options && !this.initialized) {
      this.init(options);
    }
  }

  init(options: UidInitOptions = {}) {
    if (this.closed) {
      return;
    }
    const { baseUrl, callback, refreshRetryPeriod } = options;
    if (refreshRetryPeriod !== undefined && refreshRetryPeriod < 1000) {
      throw new RangeError("Expected refreshRetryPeriod of at least 1000");
    }
    const first = !this.initialized;
    this.operator.baseUrl = baseUrl ?? this.operator.baseUrl;
    this.retry = refreshRetryPeriod ?? this.retry;
    if (callback && !this.reports.includes(callback)) {
      this.reports.push(callback);
    }
    if (first) {
      this.store.options = { ...options };
      this.store.saveOptions();
      this.adopt(options.identity ?? this.store.loadNewest() ?? null);
    } else {
      this.update(options);
    }
    this.initialized = true;
    this.notify("InitCompleted");
    if (this.hasOptedOut()) {
      this.notify("OptoutReceived");
    }
  }
  private update({ identity, ...options }: UidInitOptions) {
    const { current } = this;
    if (
      identity &&
      (!current || identity.identity_expires > current.identity_expires)
    ) {
      this.adopt(identity);
      // A status callback can end this client.
      if (this.closed) {
        return;
      }
    }
    if (options.refreshRetryPeriod !== undefined) {
      this.schedule();
    }
    const kept = this.store.load();
    this.store.clearOptions();
    const moved = { ...this.store.options, ...options };
    if (kept) {
      this.store.clear();
    }
    this.store = new IdentityStore(this.product, moved);
    this.store.saveOptions();
    if (kept) {
      this.store.save(kept);
    }
  }

  private describe(candidate: StoredIdentity | null): Verdict {
    if (!candidate) {
      return failed(identityStatus.NO_IDENTITY, "Identity not available");
    }
    if (isOptout(candidate)) {
      return failed(identityStatus.OPTOUT, "User has opted out");
    }
    if (!isIdentity(candidate) || !candidate.advertising_token) {
      const text = "advertising_token is not available or is not valid";
      return failed(identityStatus.INVALID, text);
    }
    if (!candidate.refresh_token) {
      const text = "refresh_token is not available or is not valid";
      return failed(identityStatus.INVALID, text);
    }
    if (past(candidate.refresh_expires)) {
      const text = "Identity expired, refresh expired";
      return failed(identityStatus.REFRESH_EXPIRED, text);
    }
    if (past(candidate.identity_expires)) {
      return {
        identity: candidate,
        status: identityStatus.EXPIRED,
        text: "Identity expired, refresh still valid",
      };
    }
    return this.current === undefined
      ? {
          identity: candidate,
          status: identityStatus.ESTABLISHED,
          text: "Identity established",
        }
      : {
          identity: candidate,
          status: identityStatus.REFRESHED,
          text: "Identity refreshed",
        };
  }
  /** Store an identity, an opt-out, or nothing, and report the result. */
  private accept(
    candidate: StoredIdentity | null,
    override?: Omit<Verdict, "identity">
  ) {
    if (this.closed) {
      return null;
    }
    const verdict = this.describe(candidate);
    const { identity } = verdict;
    const { status, text } = override ?? verdict;
    const unchanged =
      identity &&
      !isOptout(this.current) &&
      identity.advertising_token === this.current?.advertising_token;
    if (unchanged) {
      return identity;
    }
    if (identity) {
      this.store.save(identity);
    } else if (status === identityStatus.OPTOUT) {
      this.store.saveOptout();
    } else {
      this.disconnect();
    }
    this.current = this.store.load() ?? null;
    const token = this.getAdvertisingToken();
    for (const report of this.reports) {
      try {
        report({
          advertisingToken: token,
          advertising_token: token,
          status,
          statusText: text,
        });
      } catch (error) {
        globalThis.reportError?.(error);
      }
    }
    return identity;
  }
  private adopt(candidate: StoredIdentity | null) {
    const identity = this.accept(candidate);
    if (isIdentity(identity)) {
      if (past(identity.refresh_from)) {
        this.refresh(identity);
      } else {
        this.schedule();
      }
    }
  }
  private schedule() {
    clearTimeout(this.timer);
    if (this.closed) {
      return;
    }
    this.timer = setTimeout(() => {
      if (!this.isLoginRequired()) {
        this.adopt(this.store.load() ?? null);
      }
    }, this.retry);
  }
  private async refresh(identity: UidIdentity) {
    try {
      const reply = await this.operator.refresh(identity);
      if (reply.status === "success") {
        const status = identityStatus.REFRESHED;
        this.accept(reply.identity, { status, text: "Identity refreshed" });
        this.schedule();
      } else if (reply.status === "optout") {
        const status = identityStatus.OPTOUT;
        this.accept(null, { status, text: "User opted out" });
        this.notify("OptoutReceived");
      } else {
        const status = identityStatus.REFRESH_EXPIRED;
        this.accept(null, { status, text: "Refresh token expired" });
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      this.accept(identity);
      if (!past(identity.refresh_expires)) {
        this.schedule();
      }
    }
    this.notify("IdentityUpdated");
  }

  private requireInit() {
    if (!this.initialized) {
      throw new Error("Cannot set identity before calling init.");
    }
  }
  private async generate(
    field: "email_hash" | "phone_hash",
    hash: string,
    keys: UidKeys
  ) {
    if (
      !keys.serverPublicKey.startsWith(`${this.product.name}-X-`) ||
      !keys.subscriptionId
    ) {
      throw new TypeError(
        `Expected a ${this.product.name} public key and a subscription ID`
      );
    }
    const reply = await this.operator.generate(
      JSON.stringify({ [field]: hash }),
      keys
    );
    if (reply.status === "success") {
      this.setIdentity(reply.identity);
    } else if (reply.status === "optout") {
      const status = identityStatus.OPTOUT;
      this.accept(null, { status, text: "User has opted out" });
      this.notify("OptoutReceived");
      this.notify("IdentityUpdated");
    } else {
      throw new Error("Unexpected status received from the UID service");
    }
  }
  async setIdentityFromEmail(email: string, keys: UidKeys) {
    this.requireInit();
    const address = normalizeEmail(email);
    if (!address) {
      throw new Error("Invalid email address");
    }
    await this.generate("email_hash", await hashIdentifier(address), keys);
  }
  async setIdentityFromEmailHash(hash: string, keys: UidKeys) {
    this.requireInit();
    if (!isBase64Hash(hash)) {
      throw new Error("Invalid hash");
    }
    await this.generate("email_hash", hash, keys);
  }
  async setIdentityFromPhone(phone: string, keys: UidKeys) {
    this.requireInit();
    if (!isNormalizedPhone(phone)) {
      throw new Error("Invalid phone number");
    }
    await this.generate("phone_hash", await hashIdentifier(phone), keys);
  }
  async setIdentityFromPhoneHash(hash: string, keys: UidKeys) {
    this.requireInit();
    if (!isBase64Hash(hash)) {
      throw new Error("Invalid hash");
    }
    await this.generate("phone_hash", hash, keys);
  }
  setIdentity(identity: StoredIdentity) {
    this.requireInit();
    if (this.closed) {
      return;
    }
    this.operator.abort();
    this.adopt(identity);
    if (isOptout(identity)) {
      this.notify("OptoutReceived");
    }
    this.notify("IdentityUpdated");
  }

  private known() {
    return this.current ?? peek(this.product) ?? null;
  }
  /** The token cannot be used right now, but a refresh can still bring it back. */
  private suspended(identity: StoredIdentity | null) {
    return identity
      ? past(identity.identity_expires) && !past(identity.refresh_expires)
      : this.operator.busy;
  }
  getIdentity() {
    const identity = this.known();
    return isIdentity(identity) && !this.suspended(identity) ? identity : null;
  }
  getAdvertisingToken() {
    return this.getIdentity()?.advertising_token;
  }
  /** Wait for a token that is being requested. Rejects when there is none. */
  async getAdvertisingTokenAsync() {
    if (this.closed) {
      throw new Error(`${this.product.name} client was disposed`);
    }
    const token = this.getAdvertisingToken();
    if (!this.settled || this.operator.busy) {
      const { promise, reject, resolve } = Promise.withResolvers<string>();
      this.waiting.push({ reject, resolve });
      return await promise;
    }
    if (!token) {
      throw new Error("Identity not available");
    }
    return token;
  }
  isInitComplete() {
    return this.initialized;
  }
  isIdentityAvailable() {
    const identity = this.known();
    return (
      (identity !== null &&
        !past(identity.refresh_expires) &&
        !this.suspended(identity)) ||
      this.operator.busy
    );
  }
  isLoginRequired() {
    return !this.suspended(this.known()) && !this.isIdentityAvailable();
  }
  hasOptedOut() {
    return this.initialized ? isOptout(this.current ?? null) : undefined;
  }
  /** Forget the identity, stop its requests and wait for a new one. */
  disconnect() {
    this.stop(`${this.product.name} SDK aborted.`);
    this.settled = true;
    this.store.clear();
    this.current = undefined;
    this.notify("IdentityUpdated");
  }
  private stop(reason: string) {
    clearTimeout(this.timer);
    this.operator.abort();
    for (const { reject } of this.waiting.splice(0)) {
      reject(new Error(reason));
    }
  }
  /** Delete the saved settings, which would start the client on the next page. */
  forget() {
    this.close();
    this.disconnect();
    this.store.clearOptions();
  }
  /** From now on this client stores and sends nothing, also for a page that kept it. */
  private close() {
    this.closed = true;
    this.operator.close();
  }
  /** Stop all work and keep the identity for the next page. */
  dispose() {
    this.close();
    this.stop(`${this.product.name} client was disposed`);
    this.callbacks.length = 0;
    Reflect.deleteProperty(this.callbacks, "push");
  }
}
