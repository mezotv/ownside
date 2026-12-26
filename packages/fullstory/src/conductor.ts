import { later } from "@ownside/core/client";
import { fieldsOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { messages } from "./api-types.js";
import type { Call, ObserveOptions } from "./api-types.js";
import { answerNothing, CommandBatch, dataOf } from "./commands.js";
import type { Outcome } from "./commands.js";
import { Cookies } from "./cookies.js";
import { createEnvironment, describeEnvironment } from "./environment.js";
import type { Environment, EnvironmentOptions } from "./environment.js";
import { IdentityStore } from "./identity.js";
import type { InitConfig } from "./init-config.js";
import { kinds, reasons } from "./kinds.js";
import { Observers } from "./observers.js";
import { PageView } from "./page-view.js";
import type { Runner } from "./runner.js";
import { Server } from "./server.js";
import { describeSession } from "./session-link.js";
import { adoptSessionUid } from "./session.js";
import { SocketTransport } from "./socket.js";
import { Variables } from "./variables.js";
import type { View } from "./view.js";

const states = { disabled: 4, running: 3, starting: 2, stopped: 1 };
const week = 7 * 24 * 60 * 60 * 1000;
const captureWaits = 14;

const nothing = () => {
  // The page did not ask for the result.
};

const applyUser = (
  identity: IdentityStore,
  { appId, reidentified }: Outcome
) => {
  if (reidentified) {
    identity.clear();
  } else if (appId === "") {
    identity.forgetAppId();
  }
  if (appId) {
    identity.setAppId(appId);
  }
};

/** Run the page views of a page and answer its commands. */
export class Conductor implements Runner {
  readonly #observers = new Observers();
  readonly #options: EnvironmentOptions;
  readonly #signal: AbortSignal;
  readonly #variables = new Variables();
  readonly #view: View;
  #answers: Pick<Outcome, "accepted" | "refused"> = {
    accepted: [],
    refused: [],
  };
  #environment: Environment;
  #identity: IdentityStore | undefined;
  #init: InitConfig | undefined;
  #isDomReady = false;
  #isLoaded = false;
  #page: PageView | undefined;
  #queue: Call[];
  #ran = false;
  /** Another page view that begins shortly, unless the page stops the recording first. */
  #renewal: { isIdentityChange: boolean } | undefined;
  #signals: Fields | null = null;
  #split: [reason: number, isIdentityChange: boolean] | undefined;
  #state = states.stopped;
  /** Starts a page view that waits for the page to ask for it. */
  #waiting: (() => void) | undefined;

  constructor(
    options: EnvironmentOptions,
    signal: AbortSignal,
    queue: Call[],
    view: View
  ) {
    this.#options = options;
    this.#environment = createEnvironment(options);
    this.#queue = queue;
    this.#signal = signal;
    this.#view = view;
    signal.addEventListener("abort", () => this.#withdraw(), { once: true });
    if (options.organization) {
      this.#open(false);
      this.#watchDocument();
    } else {
      this.#state = states.disabled;
      this.#refuseQueue();
      this.#observers.notify("shutdown", { reason: reasons.error });
    }
    this.#observers.notify("internal/fs-init", {});
  }

  get page() {
    return this.#page;
  }

  /** Run a command, now or as soon as a page view can take it. */
  run([name, argument, source, resolve = nothing, reject, version]: Call) {
    const call: Call = [name, argument, source, resolve, reject, version];
    if (name === "getConfig") {
      resolve(this.#describe(dataOf(argument)));
      return;
    }
    if (this.#state === states.disabled) {
      reject?.(new Error(messages.disabled));
      return;
    }
    const starts = name === "start" || name === "restart";
    const stops = name === "shutdown" || (name === "rec" && !argument);
    if (stops && (this.#renewal || this.#split)) {
      this.#cancelRenewal();
      resolve(answerNothing());
    } else if (this.#state === states.stopped && reject && !starts) {
      reject(new Error(messages.shutdown));
    } else if (this.#page && !this.#split) {
      this.#apply(this.#page, call);
    } else {
      this.#queue.push(call);
      if (starts) {
        this.start();
      }
    }
  }

  start(force = false) {
    if (this.#state === states.disabled) {
      return;
    }
    this.#endRenewal();
    if (this.#waiting) {
      this.#waiting();
      this.#waiting = undefined;
      return;
    }
    if (this.#page) {
      if (!force) {
        return;
      }
      this.stop(reasons.frame);
    }
    this.#open(true);
  }

  stop(reason: number = reasons.api) {
    this.#state = states.stopped;
    if (!this.#page || this.#waiting) {
      return;
    }
    const page = this.#page;
    this.#rememberSignals(page);
    this.#page = undefined;
    page.stop(reason);
    this.#variables.endPage(reason);
    this.#observers.notify("shutdown", { reason });
  }

  setCookie(name: string, value: string) {
    this.#identity?.cookies.set(
      name,
      value,
      new Date(Date.now() + week).toUTCString()
    );
  }

  session(format?: Value) {
    return describeSession(this.#environment, this.#page?.session, format);
  }

  #withdraw() {
    this.#page?.discard();
    this.#page = undefined;
    this.#state = states.disabled;
    this.#settle(true);
    this.#refuseQueue();
    this.#observers.clear();
  }

  /** End the page view and begin another one. */
  readonly #renew = (reason: number, isIdentityChange = false) => {
    if (this.#state === states.starting) {
      this.#split = [reason, isIdentityChange];
      return;
    }
    this.stop(reason);
    if (reason === reasons.idle && this.#environment.disableResume) {
      return;
    }
    const renewal = { isIdentityChange };
    this.#renewal = renewal;
    // The page finishes what it is doing in two steps.
    later(this.#signal, 0, () => {
      later(this.#signal, 0, () => {
        if (this.#renewal === renewal) {
          this.start();
        }
      });
    });
  };

  /** The visitor before must not continue, whether or not a page view follows. */
  #endRenewal() {
    if (this.#renewal?.isIdentityChange) {
      this.#identity?.clear();
    }
    this.#renewal = undefined;
  }

  /** The page stopped the recording before the next page view began. */
  #cancelRenewal() {
    if (this.#split) {
      const [, isIdentityChange] = this.#split;
      this.#split = undefined;
      this.#renewal = { isIdentityChange };
    }
    this.stop();
    this.#endRenewal();
    const calls = this.#queue;
    this.#queue = [];
    for (const call of calls) {
      const [name, argument, source, resolve, reject, version] = call;
      if (name === "observe") {
        this.#observe(call);
      } else if (reject && name !== "setIdentity") {
        reject(new Error(messages.shutdown));
      } else {
        // The next page view records it, if the page asks for one.
        this.#queue.push([
          name,
          argument,
          source,
          undefined,
          undefined,
          version,
        ]);
        resolve?.(answerNothing());
      }
    }
  }

  #open(isRestart: boolean) {
    const calls = this.#queue;
    this.#queue = [];
    const environment = createEnvironment(this.#options, this.#init?.env);
    environment.captureOnStartup ||= this.#ran;
    this.#environment = environment;
    const identity = new IdentityStore(
      new Cookies((problems) => {
        for (const { name, store, value } of problems) {
          this.#page?.record({
            Args: [name, store, value],
            Kind: kinds.cookieProblem,
          });
        }
      }),
      environment.organization
    );
    this.#identity = identity;
    const server = new Server(
      environment.hosts,
      this.#signal,
      environment.useSocket && "WebSocket" in this.#view
        ? new SocketTransport(this.#signal)
        : undefined
    );
    const page = new PageView({
      environment,
      identity,
      isRestart,
      onBundle: (observation) =>
        this.#observers.notify("internal/bundle", observation),
      onRefusal: () => this.#endPage(page),
      server,
      signal: this.#signal,
      split: this.#renew,
      view: this.#view,
    });
    page.init = this.#init;
    if (isRestart) {
      for (const event of this.#variables.kept) {
        page.record(event);
      }
    }
    page.record({
      Args: [captureWaits, !environment.captureOnStartup],
      Kind: kinds.features,
    });
    const outcome = this.#evaluate(page, calls);
    applyUser(identity, outcome);
    adoptSessionUid(identity, environment.sessionUid);
    this.#take(page, outcome);
    this.#announceUser(outcome);
    this.#page = page;
    const begin = () => {
      void this.#begin(page, isRestart, outcome.reidentified);
    };
    if (outcome.enabled ?? environment.captureOnStartup) {
      begin();
    } else {
      this.#waiting = begin;
    }
  }

  /** The service refused more of this page view, which must not start again on its own. */
  #endPage(page: PageView) {
    this.#rememberSignals(page);
    page.stop(reasons.error);
  }

  async #begin(page: PageView, isRestart: boolean, isNewVisitor: boolean) {
    this.#state = states.starting;
    if (isRestart && this.#isDomReady) {
      page.domReady();
    }
    const started = await page.start(isNewVisitor);
    if (this.#signal.aborted) {
      return;
    }
    if (page !== this.#page) {
      if (page.session) {
        this.#announceStart(page);
        this.#settle(false);
      }
      return;
    }
    if (!started) {
      this.#state = states.disabled;
      page.stop(reasons.error);
      this.#observers.notify("shutdown", { reason: reasons.error });
      this.#settle(true);
      return;
    }
    this.#ran = true;
    this.#state = states.running;
    if (this.#split) {
      const [reason, isIdentityChange] = this.#split;
      this.#split = undefined;
      this.#renew(reason, isIdentityChange);
    }
    this.#announceStart(page);
    this.#settle(false);
  }

  #announceStart(page: PageView, once = false) {
    this.#observers.notify(
      "start",
      {
        env: describeEnvironment(this.#environment),
        sessionUrl: page.url() ?? "",
        settings: page.settings?.raw,
      },
      once
    );
  }

  #announceUser({ userChange }: Outcome) {
    if (userChange) {
      this.#observers.notify("internal/user", userChange);
    }
  }

  /** Answer the commands that waited for the start. */
  #settle(failed: boolean) {
    const { accepted, refused } = this.#answers;
    this.#answers = { accepted: [], refused: [] };
    for (const answer of accepted) {
      if (failed) {
        answer.reject(messages.disabled);
      } else {
        answer.resolve();
      }
    }
    for (const answer of refused) {
      answer.reject();
    }
  }

  #apply(page: PageView, call: Call) {
    const outcome = this.#evaluate(page, [call]);
    if (this.#identity) {
      applyUser(this.#identity, outcome);
    }
    if (outcome.reidentified) {
      this.#queue.push(call);
      this.#renew(reasons.identity, true);
    } else {
      this.#take(page, outcome);
      this.#announceUser(outcome);
    }
    if (outcome.enabled === true) {
      this.start();
    } else if (outcome.enabled === false) {
      this.stop();
    }
  }

  #evaluate(page: PageView, calls: Call[]) {
    const batch = new CommandBatch({
      clean: (text) => page.messages.clean(text),
      config: (options) => this.#describe(options),
      inFrame: false,
      init: this.#init,
      isStarted: this.#state !== states.stopped,
      log: (level, texts) => page.messages.describe(level, texts, "fs"),
      nodeId: (node) => page.nodeId(dataOf(node)),
      observe: (options) => this.#observers.add(options),
      savedHash: this.#identity?.current.appKeyHash,
      session: (format) =>
        describeSession(this.#environment, page.session, format),
      variables: this.#variables,
    });
    for (const call of calls) {
      batch.run(call);
    }
    return batch.outcome;
  }

  /** Record what the commands say and answer them. */
  #take(page: PageView, outcome: Outcome) {
    for (const event of outcome.events) {
      page.record(event);
    }
    if (outcome.consent !== undefined) {
      page.setConsent(outcome.consent);
    }
    if (outcome.init) {
      this.#init = outcome.init;
      page.init = outcome.init;
    }
    if (outcome.console !== undefined) {
      page.messages.watch(outcome.console);
    }
    const isReady = Boolean(page.session?.canLink);
    if (outcome.enabled === false || isReady) {
      for (const answer of outcome.accepted) {
        answer.resolve();
      }
      const text = outcome.enabled === false ? messages.shutdown : undefined;
      for (const answer of outcome.refused) {
        answer.reject(text);
      }
      if (isReady && outcome.enabled !== false && outcome.observesStart) {
        this.#announceStart(page, true);
      }
    } else {
      this.#answers.accepted.push(...outcome.accepted);
      this.#answers.refused.push(...outcome.refused);
    }
  }

  #describe(options: Value): Value {
    if (fieldsOf(options).type === "signals") {
      if (this.#page) {
        this.#rememberSignals(this.#page);
      }
      return this.#signals;
    }
    if (!this.#options.organization) {
      return null;
    }
    const { user } = this.#variables;
    return {
      env: describeEnvironment(this.#environment),
      ...(user && { user }),
    };
  }

  #rememberSignals(page: PageView) {
    const known = page.settings;
    if (known) {
      const selectors = (wanted: number) =>
        known.behaviorBlocks
          .filter(
            ({ selector, signals }) => selector && signals.includes(wanted)
          )
          .map(({ selector }) => selector);
      this.#signals = { deadClick: selectors(1), rageClick: selectors(2) };
    }
  }

  #observe([_name, argument, _source, resolve, reject]: Call) {
    // SAFETY: The observers check the callback before they use it.
    const handle = this.#observers.add((argument ?? {}) as ObserveOptions);
    if (handle) {
      resolve?.(handle);
    } else {
      reject?.(new Error("Invalid event type or missing callback"));
    }
  }

  /** Observers learn that nothing will be recorded. Everything else fails. */
  #refuseQueue() {
    for (const call of this.#queue) {
      const [name, _argument, _source, resolve, reject] = call;
      if (name === "observe") {
        this.#observe(call);
      } else if (name === "getConfig") {
        resolve?.(null);
      } else {
        reject?.(new Error(messages.disabled));
      }
    }
    this.#queue = [];
  }

  #watchDocument() {
    const { document } = this.#view;
    const signal = this.#signal;
    const onReady = () => {
      if (!this.#isDomReady) {
        this.#isDomReady = true;
        this.#page?.domReady();
      }
    };
    const onLoad = () => {
      onReady();
      if (!this.#isLoaded) {
        this.#isLoaded = true;
        this.#page?.load();
      }
    };
    if (document.readyState === "complete") {
      onLoad();
    } else if (document.readyState === "interactive") {
      onReady();
    }
    document.addEventListener("DOMContentLoaded", onReady, { signal });
    this.#view.addEventListener("load", onLoad, { signal });
  }
}
