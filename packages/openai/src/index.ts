import { observeRules } from "@ownside/core/automation";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import { tryBeacon } from "@ownside/core/transport";
import { accountClaims } from "@ownside/events/accounts";

import { offerBatch, requestClick } from "./app.js";
import { formMatch } from "./automation.js";
import type { AccountOptions } from "./automation.js";
import {
  clientHints,
  denied,
  firstVisit,
  identifiers,
  namesClick,
  persist,
  revoke,
  safeUrl,
  storeClick,
  testSession,
} from "./browser.js";
import { matching, prepare } from "./events.js";
import type { Measurement, User } from "./events.js";

export type { AccountOptions, OpenAIRule } from "./automation.js";
export type {
  Content,
  EventName,
  EventOptions,
  Measurement,
  User,
} from "./events.js";
export interface InitOptions {
  pixelId?: string;
  user?: User;
  debug?: boolean;
  oppref?: string;
}
export interface ClientOptions extends InitOptions, AccountOptions {
  pixelId: string;
  consent?: boolean;
}

interface ConsentOptions {
  consent?: boolean;
}
/** Matching and rules need a pixel ID. Consent applies to every pixel. */
export type InstallOptions = ConsentOptions &
  (AccountOptions | { [Key in keyof AccountOptions]?: never });

export type Command =
  | ["init", InitOptions]
  | ["consent", boolean]
  | ["measure", ...Measurement]
  | ["measureSingle", string, ...Measurement];
const version = "0.1.106";
const shoppingEvents = new Set([
  "page_viewed",
  "items_added",
  "checkout_started",
  "order_created",
]);

const diagnostic = {
  dropped_event_count: 0,
  dropped_event_name_counts: {},
  dropped_event_phase_counts: {},
  dropped_event_reason_counts: {},
  schema_version: 1,
  type: "diagnostic",
};

const source = () => ({
  referrer_url: safeUrl(document.referrer),
  source_url: safeUrl(location.href),
});
const lifecycle = () => ({
  ...source(),
  data: { type: "sdk_lifecycle" },
  id: crypto.randomUUID(),
  timestamp_ms: Date.now(),
  type: "openai::sdk_init",
});
type Pending = NonNullable<ReturnType<typeof prepare>> &
  ReturnType<typeof source> & { timestamp_ms: number };
type Entry = (
  | Pending
  | ReturnType<typeof lifecycle>
  | {
      data: typeof diagnostic;
      id: string;
      timestamp_ms: number;
      type: "oai::diagnostic";
      oppref?: string | undefined;
    }
) & { test_session_id: string | null; oppcref?: string | undefined };

const largestBatch = 65_536;
const send = async (
  pixelId: string,
  body: string,
  count: number,
  leaving: boolean,
  signal: AbortSignal
) => {
  const endpoint = new URL("https://bzr.openai.com/v1/sdk/events");
  endpoint.search = new URLSearchParams({
    ec: String(count),
    pid: pixelId,
    st: "oaiq-web",
    sv: version,
    t: String(Date.now()),
  }).toString();
  try {
    if (leaving && tryBeacon(endpoint, body)) {
      return true;
    }
    await fetch(endpoint, {
      body,
      credentials: "include",
      headers: { "Content-Type": "text/plain" },
      keepalive: new Blob([body]).size <= largestBatch,
      method: "POST",
      mode: "no-cors",
      signal,
    });
    return true;
  } catch {
    return false;
  }
};

const isMeasurement = (event: Entry) => !event.type.includes("::");
/** The ChatGPT app takes measurements, but no first-visit, shopping or private events. */
const suitsApp = (events: Entry[], body: string) =>
  events.length <= 100 &&
  events.some(isMeasurement) &&
  events.every(
    (event) =>
      !event.oppcref &&
      !("opt_out" in event && event.opt_out) &&
      !("is_first_visit_in_session" in event.data)
  ) &&
  new Blob([body]).size <= largestBatch;

class Pixel {
  readonly id: string;
  readonly events: Entry[] = [];
  readonly test: ReturnType<typeof testSession>;
  get session() {
    return this.test && this.test.expiresAtMs > Date.now()
      ? this.test.testSessionId
      : null;
  }
  readonly attribution: ReturnType<typeof identifiers>;
  readonly signal: AbortSignal;
  readonly hints = clientHints();
  readonly matchingScope: ParentNode | undefined;
  readonly retries = new Set<number>();
  /** Batches that the app has not answered. Each entry sends its batch to OpenAI instead. */
  readonly offered = new Set<() => void>();
  readonly config: { automatic_advanced_matching: string };
  user: ReturnType<typeof matching>;
  timer: number | undefined;
  debug: boolean;
  constructor(
    id: string,
    options: InitOptions,
    early: Pending[],
    signal: AbortSignal,
    matchingScope: ParentNode | undefined
  ) {
    this.matchingScope = matchingScope;
    this.config = {
      automatic_advanced_matching: matchingScope ? "enabled" : "disabled",
    };
    this.id = id;
    this.signal = signal;
    this.user = matching(options.user);
    this.debug = options.debug ?? false;
    this.test = testSession(id);
    this.attribution = identifiers(id, options.oppref);
    for (const event of early) {
      this.enqueue(event);
    }
  }
  /** Report the start, once the app had time to name the click. */
  start(click?: string) {
    const { config, id, signal } = this;
    if (click) {
      this.attribution.oppref = click;
    }
    this.events.push({ ...lifecycle(), test_session_id: this.session });
    const visit = firstVisit(id);
    if (visit.first || visit.grant) {
      const data = {
        ...diagnostic,
        config: this.session ? undefined : config,
        consent: true,
        is_first_consent_grant_in_session: visit.grant || undefined,
        is_first_visit_in_session: visit.first || undefined,
      };
      this.events.push({
        data,
        id: crypto.randomUUID(),
        oppref: this.attribution.oppref,
        test_session_id: null,
        timestamp_ms: Date.now(),
        type: "oai::diagnostic",
      });
    }
    if (this.session || !(visit.first || visit.grant)) {
      queueMicrotask(() => {
        if (!signal.aborted) {
          const data = { ...diagnostic, config };
          this.events.push({
            data,
            id: crypto.randomUUID(),
            test_session_id: this.session,
            timestamp_ms: Date.now(),
            type: "oai::diagnostic",
          });
          this.schedule();
        }
      });
    }
    this.schedule();
  }
  schedule() {
    this.timer ??= window.setTimeout(() => this.flush(), 1250);
  }
  enqueue(event: Pending) {
    this.events.push({
      ...event,
      oppcref: shoppingEvents.has(event.type)
        ? this.attribution.shopping
        : undefined,
      test_session_id: this.session,
    });
    this.schedule();
  }
  clear() {
    for (const timer of this.retries) {
      window.clearTimeout(timer);
    }
    this.retries.clear();
    this.offered.clear();
    window.clearTimeout(this.timer);
    this.events.length = 0;
    this.user = undefined;
  }
  async flush(leaving = false) {
    window.clearTimeout(this.timer);
    this.timer = undefined;
    const last = this.events.at(-1);
    if (!last || this.signal.aborted || denied()) {
      this.events.length = 0;
      return;
    }
    // Keep this batch reachable by pagehide while client hints are pending.
    // An overlapping flush may already have claimed some or all of it.
    const needsHints = !leaving && this.events.some(isMeasurement);
    const allowMatching =
      needsHints &&
      !this.events.some((event) => "opt_out" in event && event.opt_out);
    const [hints, fm] = needsHints
      ? await Promise.all([
          this.hints,
          allowMatching && this.matchingScope
            ? formMatch(this.matchingScope)
            : undefined,
        ])
      : [];
    const count = this.events.indexOf(last) + 1;
    const events = this.events.splice(0, count);
    if (!events.length || this.signal.aborted || denied()) {
      return;
    }
    const measured = events.some(isMeasurement);
    if (this.debug) {
      console.debug("[oaiq] dispatching", events.length, "events");
    }
    const { obref, oppref } = this.attribution;
    const user = fm ? { ...this.user, fm } : this.user;
    const body = JSON.stringify({
      client_hints: hints,
      events,
      obref,
      oppref,
      user: measured ? user : undefined,
    });
    if (
      !leaving &&
      oppref &&
      suitsApp(events, body) &&
      (await this.offer(body, events.length))
    ) {
      return;
    }
    await this.deliver(body, events.length, leaving);
  }
  /** Offer a batch to the ChatGPT app. Resolves to true when nothing is left to send. */
  async offer(body: string, count: number) {
    const sendNow = () => {
      this.offered.delete(sendNow);
      if (!denied()) {
        this.deliver(body, count, true);
      }
    };
    this.offered.add(sendNow);
    const batch = { body, pixelId: this.id, sdkVersion: version };
    const accepted = await offerBatch(batch, count);
    // Leaving the page or a withdrawal can settle the batch before the app answers.
    return !this.offered.delete(sendNow) || accepted || denied();
  }
  leave() {
    for (const sendNow of this.offered) {
      sendNow();
    }
    this.flush(true);
  }
  async deliver(body: string, count: number, leaving: boolean) {
    const delivered = await send(this.id, body, count, leaving, this.signal);
    if (
      !delivered &&
      !leaving &&
      !this.signal.aborted &&
      !denied() &&
      this.retries.size < 3
    ) {
      // Keep the original IDs and hashed fields for one retry. Never rescan the form.
      const timer = window.setTimeout(() => {
        this.retries.delete(timer);
        if (!this.signal.aborted && !denied()) {
          send(this.id, body, count, false, this.signal);
        }
      }, 5000);
      this.retries.add(timer);
    }
  }
}

// The browser dispatches storage events only to other documents.
const withdrawals = new WeakMap<Document, Set<() => () => void>>();
const client = (
  account: Partial<AccountOptions>,
  granted: boolean,
  route: string
) => {
  const claims = accountClaims(route);
  const listeners = withdrawals.get(document) ?? new Set<() => () => void>();
  withdrawals.set(document, listeners);
  let allowed = granted && !denied();
  let disposed = false;
  let controller = new AbortController();
  const configs = new Map<string, InitOptions>();
  const pixels = new Map<string, Pixel>();
  const pending: Pending[] = [];
  let asked = false;
  let appClick: ReturnType<typeof requestClick>;
  /** The first pixel after a grant asks the ChatGPT app which ad opened the page. */
  const askApp = (signal: AbortSignal, explicit?: string) => {
    if (namesClick(explicit)) {
      appClick?.finish();
    } else if (!asked) {
      appClick = requestClick((click) => {
        if (signal.aborted || denied()) {
          return;
        }
        appClick = undefined;
        if (click) {
          storeClick(click);
        }
        for (const pixel of pixels.values()) {
          pixel.start(click);
        }
      });
    }
    asked = true;
  };
  const measureEvent = (target: string | undefined, args: Measurement) => {
    if (disposed || !allowed || denied()) {
      return;
    }
    const value = prepare(args);
    if (!value) {
      return;
    }
    const entry = { ...value, ...source(), timestamp_ms: Date.now() };
    if (target !== undefined) {
      pixels.get(target)?.enqueue(entry);
    } else if (pixels.size) {
      for (const pixel of pixels.values()) {
        pixel.enqueue(entry);
      }
    } else {
      pending.push(entry);
    }
  };
  const measure = (...args: Measurement) => measureEvent(undefined, args);
  const measureSingle = (pixelId: string, ...args: Measurement) =>
    measureEvent(pixelId, args);
  const update = (pixel: Pixel, input: InitOptions) => {
    if (Object.hasOwn(input, "user")) {
      pixel.user = matching(input.user);
    }
    if (input.debug !== undefined) {
      pixel.debug = input.debug;
    }
  };
  const init = (input: InitOptions) => {
    if (disposed || !input) {
      return;
    }
    const only = configs.size === 1 ? configs.keys().next().value : undefined;
    const id = input.pixelId ?? only;
    if (!id || id !== String(id) || !id.trim()) {
      return;
    }
    const settings = { ...configs.get(id), ...input, pixelId: id };
    configs.set(id, { debug: settings.debug ?? false, pixelId: id });
    // A listener of the claim can dispose this client.
    if (!claims.add(`openai:${id}`) || !allowed || denied()) {
      return;
    }
    const existing = pixels.get(id);
    if (existing) {
      update(existing, input);
      return;
    }
    const selected = account.pixelId === id ? account : undefined;
    const { signal } = controller;
    askApp(signal, settings.oppref);
    const pixel = new Pixel(
      id,
      settings,
      pending.splice(0),
      signal,
      selected?.matchingScope
    );
    pixels.set(id, pixel);
    if (!appClick) {
      pixel.start();
    }
    if (selected?.rules?.length) {
      const stop = observeRules(document, selected.rules, (rule) =>
        measureSingle(id, ...rule.measurement)
      );
      signal.addEventListener("abort", stop, { once: true });
    }
  };
  /** Returns the last step. An abort listener can grant consent again. */
  const clear = () => {
    const stopped = controller;
    controller = new AbortController();
    for (const pixel of pixels.values()) {
      pixel.clear();
    }
    pixels.clear();
    pending.length = 0;
    asked = false;
    appClick = undefined;
    return () => stopped.abort();
  };
  const withdraw = () => {
    allowed = false;
    return clear();
  };
  listeners.add(withdraw);
  const consent = (grant: boolean) => {
    if (disposed || ![true, false].includes(grant)) {
      return;
    }
    persist(grant);
    if (!grant) {
      const aborts = Array.from(listeners, (notify) => notify());
      revoke();
      for (const abort of aborts) {
        abort();
      }
      return;
    }
    allowed = true;
    for (const settings of configs.values()) {
      init(settings);
    }
  };
  const flush = async () => {
    const { signal } = controller;
    if (appClick) {
      await appClick.settled;
    }
    // After a new grant, the new pixels may still wait for their own click.
    if (signal.aborted) {
      return;
    }
    await Promise.all(Array.from(pixels.values(), (pixel) => pixel.flush()));
  };
  const hide = () => {
    appClick?.finish();
    for (const pixel of pixels.values()) {
      pixel.leave();
    }
  };
  const visibility = () => {
    if (document.hidden) {
      hide();
    }
  };
  const storage = () => {
    if (denied()) {
      const abort = withdraw();
      revoke();
      abort();
    }
  };
  window.addEventListener("pagehide", hide);
  window.addEventListener("storage", storage);
  document.addEventListener("visibilitychange", visibility);
  const dispose = () => {
    disposed = true;
    claims.release();
    listeners.delete(withdraw);
    const abort = clear();
    configs.clear();
    window.removeEventListener("pagehide", hide);
    window.removeEventListener("storage", storage);
    document.removeEventListener("visibilitychange", visibility);
    abort();
  };
  const command = (...args: Command) => {
    switch (args[0]) {
      case "consent": {
        consent(args[1]);
        break;
      }
      case "init": {
        init(args[1]);
        break;
      }
      case "measure": {
        const [, ...measurement] = args;
        measure(...measurement);
        break;
      }
      case "measureSingle": {
        const [, id, ...measurement] = args;
        measureSingle(id, ...measurement);
        break;
      }
      default: {
        break;
      }
    }
  };
  const q: Command[] = [];
  return Object.assign(command, {
    __oaiqInitialized: true,
    consent,
    dispose,
    flush,
    init,
    loaded: true,
    measure,
    measureSingle,
    q,
    queue: q,
    version,
  });
};

export const createOpenAIPixel = (options: ClientOptions) => {
  if (!options.pixelId?.trim()) {
    throw new TypeError("Expected a pixel ID");
  }
  const api = client(options, options.consent !== false, "createOpenAIPixel()");
  if (options.consent) {
    api.consent(true);
  }
  api.init(options);
  return {
    consent: api.consent,
    dispose: api.dispose,
    flush: api.flush,
    measure: api.measure,
    pageView: () => api.measure("page_viewed", { type: "contents" }),
    setUser: (user: User) => api.init({ pixelId: options.pixelId, user }),
  };
};

export type Oaiq = ReturnType<typeof client>;
interface Stub {
  __oaiqInitialized?: boolean;
  q?: Command[];
  queue?: Command[];
}
interface Host extends Window {
  oaiq?: Stub;
}
const installations = createRegistry<Host, Oaiq>();
export const installOpenAIPixel = (options: InstallOptions = {}) => {
  const host: Host = window;
  const current = installations.get(host);
  if (current) {
    return current;
  }
  const previous = host.oaiq;
  if (previous?.__oaiqInitialized) {
    throw new Error("An OpenAI pixel is already installed");
  }
  const api = client(
    options,
    options.consent !== false,
    "installOpenAIPixel()"
  );
  host.oaiq = api;
  installations.set(host, api);
  const cleanup = api.dispose;
  api.dispose = () => {
    cleanup();
    installations.release(host, api);
    if (host.oaiq === api) {
      if (previous) {
        host.oaiq = previous;
      } else {
        delete host.oaiq;
      }
    }
  };
  if (options.consent) {
    api.consent(true);
  }
  const queue = previous?.q ?? previous?.queue;
  for (const args of queue?.splice(0) ?? []) {
    api(...args);
  }
  return api;
};
