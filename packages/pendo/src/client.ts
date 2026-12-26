import { consentGate } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";

import type { Agent } from "./agent.js";
import { createAgent, whenLoaded, whenVisible } from "./agent.js";
import type { AutocaptureScope } from "./autocapture.js";
import type { AccountSettings } from "./config.js";
import { createConfig } from "./config.js";
import { tierNames } from "./consent-tiers.js";
import type { Visit } from "./events.js";
import { forgetVisitor } from "./forget.js";
import type { PendoPage } from "./guide-scripts.js";
import type { HelpProvider } from "./help-providers.js";
import { createPageEvents } from "./page-events.js";
import type { PendoOptions, SettingRecord } from "./settings.js";
import { createFrameId } from "./tracer.js";

/** What both the typed client and the installer accept. */
export interface SharedOptions {
  /** The key of your application. */
  apiKey?: string | undefined;
  /**
   * Report clicks, focus, submits and changes. Off by default. Pass true for the whole
   * page, or a selector for parts of it.
   */
  autocapture?: AutocaptureScope;
  /** The settings that Pendo builds into the script of your application. */
  config?: AccountSettings;
  /** Chats and help centers that modules of a resource center open. */
  helpProviders?: HelpProvider[] | undefined;
  /** Hear about problems, such as a callback of the page that failed. */
  onError?: ((message: string, error?: Error) => void) | undefined;
}
interface RunnerOptions extends SharedOptions {
  global?: () => SettingRecord;
  /** What scripts of the page get as `pendo`. */
  page?: () => PendoPage | undefined;
}
const createVisit = (isLocked = false): Visit => ({
  frameId: createFrameId(),
  isLocked,
  sequence: 0,
});
/** Hold calls until Pendo runs, and run it only with consent. */
export const createRunner = ({
  apiKey,
  autocapture = false,
  config,
  global,
  helpProviders,
  onError,
  page,
}: RunnerOptions) => {
  const account: AccountSettings = { ...config, ...(apiKey && { apiKey }) };
  let agent: Agent | undefined;
  let asked: PendoOptions | undefined;
  let waiting: ((agent: Agent) => void)[] = [];
  let permission: AbortSignal | undefined;
  let isClosed = false;
  /** The visitor said no, which is more than not having answered yet. */
  let isDenied = false;
  let isDisposed = false;
  let visit = createVisit();
  /** The consent tiers that the page chose. They hold for the next start too. */
  let tiers: string[] | undefined;
  /** Tiers that the page chose after `initialize`, while Pendo waits for its start. */
  let queuedTiers: string[] | undefined;
  const pageEvents = createPageEvents((message, error) =>
    onError?.(message, error)
  );
  const run = (task: (agent: Agent) => void) => {
    if (agent) {
      task(agent);
    } else if (!isClosed) {
      waiting.push(task);
    }
  };
  const begin = (options: PendoOptions, signal: AbortSignal) => {
    if (agent || signal.aborted) {
      return;
    }
    const created = createAgent({
      account,
      autocapture,
      global,
      helpProviders,
      options: tiers ? { ...options, cookieConsentTiers: tiers } : options,
      page,
      pageEvents,
      report: (message, error) => onError?.(message, error),
      signal,
      visit,
    });
    // Code of the page can end the permission while Pendo is set up, or while it starts.
    if (signal.aborted) {
      return;
    }
    agent = created;
    signal.addEventListener(
      "abort",
      () => {
        agent = undefined;
      },
      { once: true }
    );
    created.start();
    if (signal.aborted) {
      return;
    }
    queuedTiers = undefined;
    for (const task of waiting.splice(0)) {
      task(created);
    }
  };
  const start = () => {
    const signal = permission;
    if (!asked || !signal || agent) {
      return;
    }
    const options = asked;
    const settings = createConfig(account, global);
    settings.setPage(options);
    if (settings.flag("disablePendo")) {
      return;
    }
    const beginNow = () => begin(options, signal);
    const beginLoaded = () =>
      settings.flag("initializeImmediately")
        ? beginNow()
        : whenLoaded(signal, beginNow);
    if (settings.flag("initializeWhenVisible")) {
      whenVisible(signal, beginLoaded);
    } else {
      beginLoaded();
    }
  };
  const forget = () => {
    const settings = createConfig(account, global);
    settings.setPage(asked ?? {});
    forgetVisitor(settings.text("publicAppId"));
  };
  const gate = consentGate((signal) => {
    permission = signal;
    start();
  });
  /** What the page asks for without consent is dropped, not kept for later. */
  const close = () => {
    isClosed = true;
    tiers = queuedTiers ?? tiers;
    queuedTiers = undefined;
    waiting = [];
  };
  return {
    agent: () => agent,
    /** A denial also deletes what is stored. */
    consent(granted: boolean) {
      if (isDisposed) {
        if (!granted) {
          forget();
        }
        return;
      }
      isDenied = !granted;
      if (granted) {
        isClosed = false;
        gate.consent(true);
        return;
      }
      const stopped = agent;
      stopped?.events.clear();
      if (stopped?.consent.current()) {
        tiers = tierNames(stopped.config.value("cookieConsentTiers"));
      }
      close();
      gate.consent(false);
      // Parts that stop can still store something, so clear after them.
      stopped?.store.clearAll();
      forget();
      // The page stopped events by itself, so a grant does not start them again.
      visit = createVisit(visit.isLocked);
    },
    dispose() {
      isDisposed = true;
      isClosed = true;
      agent?.stop();
      pageEvents.clear();
      waiting = [];
      gate.dispose();
    },
    async flush() {
      agent?.flush();
      await agent?.events.settled();
    },
    /** Wait for the first answer of the visitor, and leave what is stored alone. */
    hold: close,
    initialize(options: PendoOptions = {}) {
      const isFirst = asked === undefined;
      asked ??= options;
      if (isFirst && isDenied && !isDisposed) {
        // These options can name the application whose database has to go.
        forget();
      }
      start();
    },
    isLocked: () => visit.isLocked,
    /** Stop events, also when Pendo does not run yet. */
    lock() {
      agent?.events.lock();
      visit.isLocked = true;
    },
    pageEvents,
    run,
    /** End this run. The page can call `initialize` again. */
    teardown() {
      agent?.stop();
      pageEvents.clear();
      asked = undefined;
      queuedTiers = undefined;
      tiers = undefined;
      visit.isLocked = false;
      waiting = [];
      if (gate.active) {
        gate.consent(false);
        gate.consent(true);
      }
    },
    /** Events from the time before are not sent. */
    unlock() {
      if (agent) {
        agent.events.unlock();
      }
      visit.isLocked = false;
    },
    /** Limit what Pendo collects, also when it does not run yet. */
    updateCookieConsent(chosen: Value, described?: Fields) {
      if (agent) {
        return agent.updateCookieConsent(chosen, described);
      }
      if (isClosed) {
        tiers = tierNames(chosen);
        return;
      }
      queuedTiers = tierNames(chosen);
      waiting.push((started) => {
        started.updateCookieConsent(chosen, described);
      });
    },
  };
};
export type Runner = ReturnType<typeof createRunner>;
