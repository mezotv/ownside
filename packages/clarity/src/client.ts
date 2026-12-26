import { observeHistory } from "@ownside/core/navigation";

import { createBaseline } from "./baseline.js";
import { Fault, Metric } from "./codes.js";
import type { Entry } from "./codes.js";
import {
  allowsAnalytics,
  isChosen,
  mergeChoice,
  readGoogleConsent,
  statusFor,
  StorageSource,
  usesGoogleConsent,
} from "./consent.js";
import type { StorageChoice, StorageStatus } from "./consent.js";
import type { Failure } from "./context.js";
import { createExtractor } from "./extract.js";
import { redact } from "./masking.js";
import { sendsPrivacySignal } from "./profile.js";
import { createRun } from "./run.js";
import type { Run } from "./run.js";
import { applySettings, defaultSettings } from "./settings.js";
import type { ClaritySettings } from "./settings.js";
import { version } from "./uploader.js";
import type { Identity } from "./uploader.js";
import { clearCookies, createJar } from "./visitor.js";

export type MetadataCallback = (
  identity: Identity,
  playback: boolean,
  storage?: StorageStatus
) => void;
export interface MetadataOptions {
  /** Pass the storage status, and call again whenever it changes. */
  includeStorage?: boolean;
  /** Call again for every later page. */
  repeat?: boolean;
  /** Wait until the page is recorded in full. Defaults to true. */
  waitForPlayback?: boolean;
}
export interface IdentifiedUser {
  pageId?: string;
  sessionId?: string;
  userHint: string;
  userId: string;
}
interface Subscriber extends MetadataOptions {
  called: boolean;
  receive: MetadataCallback;
}

const storageRestart = 250;
/** What Clarity assumes for a choice without values. */
const refusal = statusFor(false, 7);
const wakeEvents = ["mousemove", "touchstart", "resize", "scroll", "pageshow"];

const sha256 = async (text: string) => {
  try {
    const bytes = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(text)
    );
    return Array.from(new Uint8Array(bytes), (byte) =>
      byte.toString(16).padStart(2, "0")
    ).join("");
  } catch {
    return "";
  }
};
const hintFor = (text: string) =>
  text.length >= 5
    ? text.slice(0, 2) + redact(text.slice(2), "*", "*")
    : redact(text, "*", "*");
/** Hash the ID of a visitor and mask the hint. */
export const describeUser = async (
  user: string,
  session?: string | null,
  page?: string | null,
  hint?: string | null
) => {
  const result: IdentifiedUser = {
    userHint: hint || hintFor(user),
    userId: user ? await sha256(user) : "",
  };
  if (session) {
    result.sessionId = session;
  }
  if (page) {
    result.pageId = page;
  }
  return result;
};
const currentPage = () => location.href.replace(location.hash, "");

/** Owns what outlives a page view: settings, cookies, subscribers and restarts. */
export class Recorder {
  readonly settings = defaultSettings();
  private readonly baseline = createBaseline();
  private readonly extractor = createExtractor();
  private readonly jar = createJar();
  private readonly lifetime = new AbortController();
  private readonly reported = new Set<string>();
  private subscribers: Subscriber[] = [];
  private run: Run | undefined;
  /** Lasts until consent is withdrawn or the recorder is disposed of. */
  private permission = new AbortController();
  private withdrawn = false;
  private status: StorageStatus | undefined;
  private page = "";
  private runs = 0;
  private restart: ReturnType<typeof setTimeout> | undefined;
  private asleep: AbortController | undefined;
  private onSignal: ((signal: string) => void) | undefined;
  /** Called whenever a run begins. */
  onStart: (() => void) | undefined;
  constructor() {
    const { signal } = this.lifetime;
    const release = observeHistory(history, () => this.checkRoute());
    signal.addEventListener("abort", release);
    window.addEventListener("popstate", () => this.checkRoute(), { signal });
    window.addEventListener(
      "pageshow",
      (event) => {
        if (event.persisted && this.runs && !this.withdrawn) {
          this.start();
          this.run?.context.fault(Fault.PageRestored, 0);
        }
      },
      { signal }
    );
  }
  /** Aborts when nothing more may be sent or stored. */
  get signal() {
    return this.permission.signal;
  }
  get active() {
    return this.run !== undefined;
  }
  start(changes: Partial<ClaritySettings> = {}) {
    const { diagnostics = this.settings.diagnostics } = changes;
    if (
      this.run ||
      this.lifetime.signal.aborted ||
      (sendsPrivacySignal() && !diagnostics)
    ) {
      return;
    }
    clearTimeout(this.restart);
    this.asleep?.abort();
    applySettings(this.settings, changes);
    if (this.withdrawn && this.status && !allowsAnalytics(this.status)) {
      // The refusal of storage from before the withdrawal still counts.
      this.settings.track = false;
    }
    this.withdrawn = false;
    this.page = currentPage();
    this.runs += 1;
    const run = createRun({
      baseline: this.baseline,
      extractor: this.extractor,
      isFirst: this.runs === 1,
      jar: this.jar,
      onConsent: (status) => {
        this.status = status;
      },
      onError: (error, identity) => this.report(error, identity),
      onGoogleConsent: () => {
        const status = usesGoogleConsent() ? readGoogleConsent() : undefined;
        if (status) {
          this.setStorage(status);
        }
      },
      onIdle: () => this.sleep(),
      onLimit: () => {
        clearCookies(this.jar, false);
        this.stop();
      },
      onReady: () => this.notify(),
      onReply: (command, value) => {
        if (command === "ACTION" && value) {
          this.settings.action?.(value);
        } else if (command === "SIGNAL" && value) {
          this.receiveSignals(value);
        }
      },
      onUnload: () => this.stop(),
      onUpgrade: () => this.notify(),
      permission: this.signal,
      settings: this.settings,
      status: this.status,
    });
    this.run = run;
    run.start();
    this.onStart?.();
  }
  stop() {
    const { run } = this;
    if (run) {
      this.run = undefined;
      run.stop();
      this.forgetCalls();
    }
  }
  /** Stop without sending anything and remove Clarity's cookies. */
  withdraw() {
    this.withdrawn = true;
    this.permission.abort();
    this.permission = new AbortController();
    clearTimeout(this.restart);
    this.asleep?.abort();
    this.run?.discard();
    this.run = undefined;
    if (this.status && !isChosen(this.status)) {
      this.status = undefined;
    }
    this.forgetCalls();
    this.clearStored();
  }
  /** Remove what this and earlier visits stored. */
  clearStored() {
    clearCookies(this.jar, true);
    try {
      sessionStorage.removeItem("_cltk");
    } catch {
      // Blocked storage has nothing to remove.
    }
  }
  dispose() {
    clearTimeout(this.restart);
    this.asleep?.abort();
    this.permission.abort();
    this.run?.discard();
    this.run = undefined;
    this.subscribers = [];
    this.lifetime.abort();
  }
  flush() {
    return this.run?.flush();
  }
  event(name: string, value?: string) {
    this.run?.event(name, value);
  }
  set(name: string, value: string | readonly string[]) {
    this.run?.set(name, value);
  }
  label(dimension: number, value: string) {
    this.run?.context.tally.label(dimension, value);
  }
  maximum(metric: number, value: number) {
    this.run?.context.tally.max(metric, value);
  }
  pause() {
    this.run?.pause();
  }
  resume() {
    this.run?.resume();
  }
  upgrade(key: string) {
    this.run?.upgrade(key);
  }
  time() {
    return this.run?.clock() ?? 0;
  }
  textByHash(hash: string) {
    return this.run?.textByHash(hash) ?? "";
  }
  /** Run a function as Clarity's own handlers do: timed, and with its errors reported. */
  measure<Values extends readonly Event[]>(task: (...values: Values) => void) {
    return (...values: Values) => {
      if (this.run) {
        this.run.context.measure(() => task(...values));
      } else {
        task(...values);
      }
    };
  }
  /** Add an event in Clarity's own format to the next upload. */
  queue(entry: Entry, plan = true) {
    this.run?.context.emit(entry, plan);
  }
  onEnd(stop: () => void) {
    this.run?.onEnd(stop);
  }
  /** Run work between the recorder's own tasks. */
  async schedule(work: () => Promise<void> | void, urgent = false) {
    await this.run?.context.scheduler.schedule(work, urgent);
  }
  signals(receive: (signal: string) => void) {
    this.onSignal = receive;
  }
  /** Allow or refuse both kinds of storage. */
  allowStorage(allowed: boolean) {
    this.setStorage(statusFor(allowed, StorageSource.Api));
  }
  setStorage(choice: StorageChoice = refusal) {
    const { run } = this;
    if (!run) {
      return;
    }
    const next = mergeChoice(this.status, choice, StorageSource.ApiV2);
    const changed =
      next.ad_Storage !== this.status?.ad_Storage ||
      next.analytics_Storage !== this.status.analytics_Storage;
    this.status = next;
    if (changed) {
      this.notify(true);
      if (!allowsAnalytics(next) && this.settings.track) {
        // Start again as an unknown visitor.
        this.settings.track = false;
        clearCookies(this.jar, true);
        this.stop();
        this.startAfter(storageRestart);
        return;
      }
    }
    run.setStatus(next, changed);
  }
  /** Keep a choice that no page recorded, for the run after the next grant. */
  remember(choice: StorageChoice = refusal) {
    this.status = mergeChoice(this.status, choice, StorageSource.ApiV2);
  }
  async identify(
    user: string,
    session?: string | null,
    page?: string | null,
    hint?: string | null
  ) {
    const { signal } = this;
    const result = await describeUser(user, session, page, hint);
    // A later grant does not cover a name from before the withdrawal.
    if (signal.aborted) {
      return result;
    }
    this.set("userId", [result.userId]);
    this.set("userHint", [result.userHint]);
    this.set("userType", [user.indexOf("@") > 0 ? "email" : "string"]);
    if (session) {
      this.set("sessionId", [session]);
    }
    if (page) {
      this.set("pageId", [page]);
    }
    return result;
  }
  metadata(receive: MetadataCallback, options: MetadataOptions = {}) {
    const { repeat = false, waitForPlayback = true } = options;
    const called =
      this.run !== undefined && (!this.settings.lean || !waitForPlayback);
    if (called) {
      this.call({ ...options, called, receive });
    }
    if (repeat || !called) {
      this.subscribers.push({ ...options, called, receive });
    }
  }
  private call({ receive, includeStorage }: Subscriber) {
    if (this.run) {
      receive(
        this.run.identity,
        !this.settings.lean,
        includeStorage ? this.status : undefined
      );
    }
  }
  private notify(storageOnly = false) {
    for (const subscriber of this.subscribers) {
      const {
        called,
        includeStorage,
        repeat,
        waitForPlayback = true,
      } = subscriber;
      const due = storageOnly ? includeStorage : !called;
      if (due && (!waitForPlayback || !this.settings.lean)) {
        this.call(subscriber);
        subscriber.called = true;
        if (!repeat) {
          this.subscribers = this.subscribers.filter(
            (entry) => entry !== subscriber
          );
        }
      }
    }
  }
  private forgetCalls() {
    for (const subscriber of this.subscribers) {
      subscriber.called = false;
    }
  }
  private startAfter(delay: number, started?: () => void) {
    clearTimeout(this.restart);
    this.restart = setTimeout(() => {
      this.start();
      started?.();
    }, delay);
  }
  private checkRoute() {
    if (this.run && this.page !== currentPage()) {
      this.stop();
      this.startAfter(this.settings.restart, () =>
        this.maximum(Metric.RouteChange, 1)
      );
    }
  }
  private sleep() {
    this.event("clarity", "suspend");
    this.stop();
    this.asleep = new AbortController();
    const { signal } = this.asleep;
    const wake = () => {
      this.start();
      this.event("clarity", "restart");
    };
    for (const type of wakeEvents) {
      const target = type.startsWith("mouse") || type.startsWith("touch");
      (target ? document : window).addEventListener(type, wake, {
        passive: true,
        signal,
      });
    }
  }
  private receiveSignals(text: string) {
    try {
      // SAFETY: Clarity sends a JSON list here. Anything else throws below.
      for (const signal of JSON.parse(text) as string[]) {
        this.onSignal?.(signal);
      }
    } catch {
      // Clarity ignores malformed signals too.
    }
  }
  private report({ message, stack }: Failure, identity: Identity) {
    const { report } = this.settings;
    if (!report || this.reported.has(message)) {
      return;
    }
    this.reported.add(message);
    const xhr = new XMLHttpRequest();
    this.signal.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.open("POST", report, true);
    xhr.send(
      JSON.stringify({
        e: stack,
        m: message,
        n: identity.pageNum,
        p: identity.projectId,
        s: identity.sessionId,
        u: identity.userId,
        v: version,
      })
    );
  }
}
