import { later } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, parseFields } from "@ownside/core/values";

import type { CenterHost, ContentLogin } from "./kc-requests.js";
import type { HubKey } from "./member-store.js";
import { MemberStore } from "./member-store.js";
import type { IdentityTokenProvider } from "./settings.js";

const second = 1000;
const minute = 60_000;
/** PX renews a login before the last fifth of its time. */
const share = 0.8;
const loginLimit = 30_000;
/** Without a provider, people read what everyone may read. */
const noIdentity: IdentityTokenProvider = () => "";
interface LoginAttempt {
  /** Whether a new identity may replace the login of a guest. */
  isUpgrade: boolean;
  provider: IdentityTokenProvider;
  round: number;
}
interface Refusal {
  code?: Value;
  status?: number;
}
/** Whether asking again with a new token can help. */
const isTemporary = ({ code, status }: Refusal, isGuest: boolean) =>
  status === undefined ||
  status >= 500 ||
  (!isGuest &&
    (status === 403 || (status === 400 && code === "invalid_token")));

/** Logs the visitor in to the content hub, for articles and posts of members. */
export class MemberLogin implements ContentLogin {
  readonly #host: CenterHost;
  readonly #center: () => string | undefined;
  readonly #store = new MemberStore();
  #running: Promise<string | undefined> | undefined;
  #runningProvider: IdentityTokenProvider | undefined;
  /** Answers of earlier rounds no longer count. */
  #round = 0;
  #cancelRenewal: (() => void) | undefined;
  #renewsAt: number | undefined;
  #cancelSearch: (() => void) | undefined;
  /** The token and the knowledge center of the search key on its way. */
  #asking: string | undefined;
  /** The token that replaced a rejected one. */
  #replacement: string | undefined;
  constructor(host: CenterHost, center: () => string | undefined) {
    this.#host = host;
    this.#center = center;
    const { hub, signal } = host;
    for (const name of ["identified", "sessionInitialized", "started"]) {
      hub.on(name, () => this.#ensure());
    }
    hub.on("tokenProvider", () => this.#ensure());
    hub.on("newUser", () => this.clear());
    hub.on("reset", () => this.clear());
    hub.on("sessionExpired", () => this.clear());
    hub.on("kcTriggered", () => this.refreshSearch());
    signal.addEventListener("abort", () => this.#forget(), { once: true });
  }
  get #provider() {
    return this.#host.settings.tokenProvider;
  }
  /** What the search of the content hub needs, if the visitor may use it. */
  get search(): HubKey | undefined {
    return this.#store.searchOf(this.#center());
  }
  headers() {
    const { token } = this.#store;
    return token ? { Authorization: `Bearer ${token}` } : undefined;
  }
  onRejected(authorization: string) {
    this.#replace(authorization.replace(/^Bearer /u, ""), () =>
      this.#authenticate(this.#provider)
    );
  }
  clear() {
    this.#abandon();
    this.#erase();
  }
  #abandon() {
    this.#round += 1;
    this.#running = undefined;
  }
  #forget() {
    this.#cancelRenewal?.();
    this.#cancelSearch?.();
    this.#renewsAt = undefined;
    this.#asking = undefined;
  }
  #erase() {
    this.#forget();
    this.#store.erase();
    this.#host.hub.emit("hubSearch");
  }
  #ensure() {
    const { settings, visitor } = this.#host;
    if (settings.is("dchEnabled") && visitor.isUser) {
      void this.#authenticate(this.#provider);
    }
  }
  async #authenticate(
    given: IdentityTokenProvider | undefined
  ): Promise<string | undefined> {
    if (!this.#host.settings.is("dchEnabled")) {
      return;
    }
    const provider = given ?? noIdentity;
    if (given && this.#running && this.#runningProvider === noIdentity) {
      this.#abandon();
    }
    const isUpgrade = Boolean(given) && this.#store.isGuestLogin;
    if (!this.#running && this.#store.remaining > minute && !isUpgrade) {
      return this.#resume(provider);
    }
    return await this.#logIn(provider, isUpgrade);
  }
  /** Go on with the login that an earlier page made. */
  #resume(provider: IdentityTokenProvider) {
    const { remaining, token } = this.#store;
    const renew = () => {
      void this.#logIn(provider);
    };
    this.#renewAfter(remaining * share, renew);
    if (this.#needsSearch) {
      this.#askSearch(renew);
    } else {
      this.#planSearch(renew);
    }
    return token;
  }
  /** Start a login, or join the one that is running. */
  #logIn(
    provider: IdentityTokenProvider,
    isUpgrade = false,
    isRepeated = false
  ): Promise<string | undefined> {
    if (this.#running) {
      return this.#running;
    }
    const round = this.#round;
    const { promise, resolve } = Promise.withResolvers<string | undefined>();
    const stop = later(this.#host.signal, loginLimit, () => {
      if (this.#round !== round) {
        resolve("");
        return;
      }
      this.#abandon();
      resolve(isRepeated ? "" : this.#logIn(provider, isUpgrade, true));
    });
    const work = async () => {
      resolve(await this.#exchange({ isUpgrade, provider, round }));
      stop();
      if (this.#running === promise) {
        this.#running = undefined;
      }
    };
    this.#running = promise;
    this.#runningProvider = provider;
    void this.#host.transport.track(work());
    return promise;
  }
  /** Trade the identity of the visitor for a token of PX. */
  async #exchange(
    attempt: LoginAttempt,
    isLast = false
  ): Promise<string | undefined> {
    const { settings, signal, transport, visitor } = this.#host;
    const { isUpgrade, provider, round } = attempt;
    const isOver = () => signal.aborted || this.#round !== round;
    let identity: string | undefined;
    try {
      identity = await provider();
    } catch {
      if (!isOver()) {
        this.#erase();
      }
      return;
    }
    if (isOver()) {
      return;
    }
    const isGuest = !identity;
    if (isGuest && isUpgrade && this.#keepsGuest) {
      return this.#resume(provider);
    }
    let refusal: Refusal = {};
    const answer = await transport.read(`${settings.api}/api/dch/token`, {
      body: { identity_token: identity || "", product_key: visitor.product },
      headers: { "Content-Type": "application/json" },
      onStatus: (status, text) => {
        refusal = { code: parseFields(text)?.error, status };
      },
    });
    if (isOver()) {
      return;
    }
    if (!answer) {
      if (isTemporary(refusal, isGuest) && !isLast) {
        return this.#exchange(attempt, true);
      }
      this.#erase();
      return;
    }
    const login = fieldsOf(answer.value);
    if (!login.access_token || !login.expires_in) {
      this.#erase();
      return;
    }
    this.#accept(login, isGuest, () => {
      void this.#logIn(provider);
    });
    return String(login.access_token);
  }
  get #keepsGuest() {
    return this.#store.isGuestLogin && this.#store.remaining > minute;
  }
  #accept(login: Fields, isGuest: boolean, renew: () => void) {
    this.#store.saveLogin(login, isGuest);
    this.#renewAfter(Number(login.expires_in) * second * share, renew);
    this.#askSearch(renew);
  }
  #renewAfter(delay: number, renew: () => void) {
    this.#cancelRenewal?.();
    this.#renewsAt = Date.now() + delay;
    this.#cancelRenewal = later(this.#host.signal, delay, () => {
      this.#renewsAt = undefined;
      renew();
    });
  }
  /** Log in again after a rejected token, unless the new one fails as well. */
  #replace(token: string, logIn: () => Promise<string | undefined>) {
    if (token !== this.#store.get("access_token")) {
      return;
    }
    this.#erase();
    if (token === this.#replacement) {
      return;
    }
    const work = async () => {
      this.#replacement = await logIn();
    };
    void work();
  }
  get #needsSearch() {
    const { searchEnd } = this.#store;
    return (
      !this.search ||
      (searchEnd !== undefined && searchEnd - Date.now() <= minute)
    );
  }
  /** Fetch the key for the search again if this knowledge center needs one. */
  refreshSearch() {
    if (this.#needsSearch) {
      this.#askSearch(() => {
        void this.#authenticate(this.#provider);
      });
    }
  }
  #askSearch(renew: () => void) {
    const center = this.#center();
    const { token } = this.#store;
    const { settings, signal, transport, visitor } = this.#host;
    const key = `${token}:${center}`;
    if (!token || !center || this.#asking === key) {
      return;
    }
    this.#asking = key;
    const work = async () => {
      let isRejected = false;
      const answer = await transport.read(
        `${settings.api}/api/dch/search-key`,
        {
          headers: { Authorization: `Bearer ${token}` },
          onStatus: (status) => {
            isRejected = status === 401;
          },
          parameters: Object.fromEntries([
            ["product_key", visitor.product],
            ["kcId", center],
          ]),
        }
      );
      if (this.#asking === key) {
        this.#asking = undefined;
      }
      if (signal.aborted) {
        return;
      }
      if (isRejected) {
        this.#replace(token, () => this.#authenticate(this.#provider));
        return;
      }
      const details = fieldsOf(answer?.value);
      const isCurrent =
        token === this.#store.get("access_token") && center === this.#center();
      if (isCurrent && details.token) {
        this.#store.saveSearch(details, center);
        this.#host.hub.emit("hubSearch");
        this.#planSearch(renew);
      }
    };
    void transport.track(work());
  }
  /** Fetch the next search key early, if it ends before the login does. */
  #planSearch(renew: () => void) {
    this.#cancelSearch?.();
    const { searchEnd } = this.#store;
    if (!searchEnd || !this.#renewsAt || searchEnd >= this.#renewsAt) {
      return;
    }
    const delay = Math.max((searchEnd - Date.now()) * share, minute);
    this.#cancelSearch = later(this.#host.signal, delay, () =>
      this.#askSearch(renew)
    );
  }
}
