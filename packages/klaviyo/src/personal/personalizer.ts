import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { isText } from "@ownside/core/values";

import type { Person, Reading } from "./records.js";
import { contacts, profileIdOf, readEvent, readProfile } from "./records.js";
import type { Lifetime } from "./token.js";
import { leeway, readLifetime } from "./token.js";

/** Asks your server for a signed token. The argument is the best identifier known. */
export type TokenProvider = (identifier: string) => Promise<string> | string;

const patience = 5000;
/** How long the first form may wait for the profile. */
const drawingLimit = 1000;
const longestPause = 30_000;
const soonest = 5000;
const names = [...contacts, "anonymous_id", "_kx"] as const;

const isSame = (one: Person, other: Person) =>
  names.every((name) => one[name] === other[name]);
/** Whether a new identity adds to the known one, instead of replacing it. */
const extendsPerson = (before: Person, after: Person) => {
  const common = contacts.filter((name) => before[name] && after[name]);
  return (
    common.length > 0 && common.every((name) => before[name] === after[name])
  );
};

/** Reject when the provider of the page takes too long. */
const limit = async (signal: AbortSignal, work: Promise<string>) => {
  const { promise, reject } = Promise.withResolvers<string>();
  const cancel = later(signal, patience, () =>
    reject(new Error("The token provider timed out"))
  );
  try {
    return await Promise.race([work, promise]);
  } finally {
    cancel();
  }
};

/**
 * Holds the signed token of the page and the profile that it unlocks. Tokens are
 * renewed before they end, and once more after Klaviyo refused one.
 */
export class Personalizer {
  profile: Fields | undefined;
  private readonly events = new Map<string, Fields>();
  private failures = 0;
  private readonly first = Promise.withResolvers<null>();
  private metrics: readonly string[] = [];
  private person: Person | undefined;
  private provider: TokenProvider | undefined;
  private pull: object | undefined;
  private recovered = false;
  private refused: string | undefined;
  private round = new AbortController();
  private readonly signal: AbortSignal;
  private timers = new AbortController();
  private token: { lifetime: Lifetime; text: string } | undefined;

  constructor(signal: AbortSignal) {
    this.signal = signal;
    signal.addEventListener("abort", () => this.forget(), { once: true });
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "visible") {
          this.request();
        }
      },
      { signal }
    );
  }

  setProvider(provider: TokenProvider) {
    this.provider = provider;
    this.pull = undefined;
    this.failures = 0;
    this.recovered = false;
    this.request();
  }

  /** The kinds of events whose latest properties the forms can show. */
  setMetrics(metrics: readonly string[]) {
    this.metrics = metrics;
    void this.load();
  }

  /** Settles once the first answers are there, or after a second without them. */
  async wait() {
    if (this.person && this.provider) {
      later(this.signal, drawingLimit, () => this.first.resolve(null));
      this.signal.addEventListener("abort", () => this.first.resolve(null), {
        once: true,
      });
      await this.first.promise;
    }
  }

  event(metricId: string | undefined) {
    return metricId === undefined ? undefined : this.events.get(metricId);
  }

  setPerson(person: Person | undefined) {
    const before = this.person;
    if (!person) {
      this.forget();
      this.person = undefined;
      return;
    }
    if (before && isSame(before, person)) {
      return;
    }
    if (before && !extendsPerson(before, person)) {
      this.forget();
    } else {
      this.drop();
    }
    this.person = person;
    if (this.current) {
      void this.load();
    } else {
      this.request();
    }
  }

  private get current() {
    if (this.token && this.token.lifetime.end - leeway < Date.now()) {
      this.forget();
    }
    return this.token?.text;
  }

  /** Remove what the token unlocked. */
  private drop() {
    this.round.abort();
    this.round = new AbortController();
    this.profile = undefined;
    this.events.clear();
  }

  private forget() {
    this.drop();
    this.timers.abort();
    this.timers = new AbortController();
    this.token = undefined;
    this.pull = undefined;
    this.failures = 0;
  }

  private request() {
    if (!this.current && !this.pull && this.provider && !this.signal.aborted) {
      void this.ask(this.provider, false);
    }
  }

  private async ask(provider: TokenProvider, isRecovery: boolean) {
    const pull = {};
    this.pull = pull;
    // Klaviyo asks after the current task, when the visitor may already be known.
    await Promise.resolve();
    const { signal } = this.timers;
    if (this.pull !== pull) {
      return;
    }
    const { _kx, email, external_id, phone_number } = this.person ?? {};
    const identifier = _kx ?? email ?? phone_number ?? external_id ?? "";
    let isAccepted = false;
    try {
      const work = (async () => await provider(identifier))();
      const text = await limit(signal, work);
      if (this.pull !== pull) {
        return;
      }
      isAccepted = this.accept(text, isRecovery);
    } catch {
      // The provider failed. Another attempt follows.
    }
    if (this.pull !== pull) {
      return;
    }
    this.pull = undefined;
    if (!isAccepted && !isRecovery) {
      const pause = Math.min(1000 * 2 ** this.failures, longestPause);
      this.failures += 1;
      later(this.timers.signal, pause, () => this.renew());
    }
  }

  private renew() {
    if (this.provider && !this.pull) {
      void this.ask(this.provider, false);
    }
  }

  /** Returns whether no other attempt is necessary. */
  private accept(text: string, isRecovery: boolean) {
    if (!isText(text)) {
      return false;
    }
    if (text === this.token?.text || text === this.refused) {
      return true;
    }
    const lifetime = readLifetime(text);
    if (!lifetime || lifetime.end - leeway <= Date.now()) {
      return false;
    }
    this.timers.abort();
    this.timers = new AbortController();
    this.token = { lifetime, text };
    this.refused = undefined;
    this.failures = 0;
    if (!isRecovery) {
      this.recovered = false;
    }
    this.schedule(lifetime);
    void this.load();
    return true;
  }

  private schedule({ end, start }: Lifetime) {
    const { signal } = this.timers;
    const now = Date.now();
    const renewal = Math.max(
      Math.min(start + 0.9 * (end - start), end - leeway),
      now + soonest
    );
    later(signal, renewal - now, () => this.renew());
    later(signal, Math.max(0, end - leeway - now), () => {
      this.forget();
      this.request();
    });
  }

  /** Read the profile, and then the events that belong to it. */
  private async load() {
    const token = this.current;
    const { person, round } = this;
    if (!token || !person) {
      return;
    }
    if (!this.profile) {
      const reading = await readProfile(token, person, round.signal);
      this.profile = this.use(reading, token, round) ?? this.profile;
    }
    const profileId = profileIdOf(this.profile);
    if (round.signal.aborted) {
      return;
    }
    if (!profileId) {
      this.first.resolve(null);
      return;
    }
    await Promise.all(
      this.metrics
        .filter((metricId) => !this.events.has(metricId))
        .map(async (metricId) => {
          const data = this.use(
            await readEvent(token, metricId, profileId, round.signal),
            token,
            round
          );
          if (data) {
            this.events.set(metricId, data);
          }
        })
    );
    this.first.resolve(null);
  }

  private use(reading: Reading, token: string, round: AbortController) {
    if (round.signal.aborted) {
      return;
    }
    if (reading.status === "found") {
      this.recovered = false;
      return reading.data;
    }
    if (reading.status === "unauthorized") {
      this.recover(token);
    }
  }

  /** Klaviyo refused the token. Ask for one other token, and not again and again. */
  private recover(token: string) {
    this.forget();
    this.refused = token;
    if (this.provider && !this.recovered) {
      this.recovered = true;
      void this.ask(this.provider, true);
    }
  }
}
