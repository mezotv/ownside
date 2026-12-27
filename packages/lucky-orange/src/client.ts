import { consentGate } from "@ownside/core/client";
import { writeStorage } from "@ownside/core/storage";
import { textOf } from "@ownside/core/values";
import type { observeVitals } from "@ownside/core/vitals";

import { createApi } from "./api.js";
import type { LuckyOrangeApi } from "./api.js";
import { forgetVisitor } from "./consent-status.js";
import { askDashboard, isHeatmap } from "./dashboard.js";
import { defaultHosts } from "./hosts.js";
import type { LuckyOrangeHosts } from "./hosts.js";
import { readOrigins } from "./integrations/hubspot.js";
import type { IntegrationOptions } from "./integrations/index.js";
import { startPicker } from "./picker.js";
import { createSettings, loadSettings } from "./settings.js";
import type { LuckyOrangeSettings } from "./settings.js";
import { createCookies, names } from "./store.js";
import { startTag } from "./tag.js";
import type { Tag } from "./tag.js";

export interface LuckyOrangeOptions extends IntegrationOptions {
  /** Share the page's existing vitals observer when supplied. */
  measureVitals?: typeof observeVitals | undefined;
  /** Defaults to true. Pass false until the visitor agrees to recording. */
  consent?: boolean;
  hosts?: Partial<LuckyOrangeHosts>;
  /**
   * Turns on live view and chat. Lucky Orange ships this secret of its message server inside the
   * original script and can change it, so the page has to provide it.
   */
  realtimeSecret?: string;
  /** Without settings the client downloads them and reads them as data. */
  settings?: LuckyOrangeSettings;
  siteId: string;
  /**
   * Send each word that a visitor types in the chat before the message is sent, as the
   * original does. Off by default, so operators only see that someone types.
   */
  typingPreview?: boolean;
}
type Task = (tag: Tag) => void;

export const createClient = ({
  hosts: ownHosts,
  measureVitals,
  hubspotForms,
  hubspotOrigins,
  realtimeSecret,
  settings: given,
  siteId,
  typingPreview,
}: Omit<LuckyOrangeOptions, "consent">) => {
  if (!/^[\w-]{1,64}$/u.test(siteId)) {
    throw new TypeError("Expected a Lucky Orange site ID");
  }
  const hosts = { ...defaultHosts, ...ownHosts };
  const hubspot = {
    forms: hubspotForms,
    origins: readOrigins(hubspotOrigins),
  };
  let lo = createApi();
  let tag: Tag | undefined;
  let waiting: Task[] = [];
  let wasGranted = false;
  let readyTasks: ((api: LuckyOrangeApi) => void)[] = [];
  let starting: Promise<void> = Promise.resolve();
  let onReady: ((api: LuckyOrangeApi) => void) | undefined;

  const load = async (signal: AbortSignal) => {
    const settings =
      given ??
      (await loadSettings({
        endpoint: `https://${hosts.settings}`,
        signal,
        siteId,
        visitorId: textOf(createCookies().read(names.uid)),
      }));
    if (!settings || signal.aborted) {
      return;
    }
    const { app, dashboard } = await askDashboard(signal);
    if (signal.aborted) {
      return;
    }
    if (app === "selector" && dashboard) {
      startPicker(
        signal,
        dashboard.window,
        dashboard.origin,
        createSettings(siteId, settings).has("site.privacy.scramble")
      );
      return;
    }
    if (app !== "core" || settings.error || isHeatmap()) {
      return;
    }
    const started = startTag(signal, createSettings(siteId, settings), {
      hosts,
      hubspot,
      measureVitals,
      realtimeSecret,
      typingPreview,
    });
    tag = started;
    started.open(lo);
    onReady?.(lo);
    const early = readyTasks;
    readyTasks = [];
    for (const task of early) {
      task(lo);
    }
    const tasks = waiting;
    waiting = [];
    for (const task of tasks) {
      task(started);
    }
  };
  const start = async (signal: AbortSignal) => {
    try {
      await load(signal);
    } catch {
      // Without settings Lucky Orange cannot run.
    }
  };
  const gate = consentGate((signal) => {
    wasGranted = true;
    signal.addEventListener(
      "abort",
      () => {
        tag = undefined;
        waiting = [];
        // The next grant fills a new object.
        lo = createApi();
      },
      { once: true }
    );
    starting = start(signal);
  });

  return {
    /** Everything starts when this becomes true and stops when it becomes false. */
    consent(granted: boolean) {
      const isWithdrawal = gate.active && !granted;
      gate.consent(granted);
      if (isWithdrawal) {
        forgetVisitor(createCookies());
        writeStorage("localStorage", names.messenger, null);
      }
    },
    dispose() {
      wasGranted = true;
      waiting = [];
      gate.dispose();
    },
    /** Send the collected events and recordings now. */
    async flush() {
      await starting;
      await tag?.flush();
    },
    /** Call this each time that the tag has started, before the waiting commands. */
    onReady(task: (api: LuckyOrangeApi) => void) {
      onReady = task;
    },
    /** Run now, or as soon as the first consent and the settings have arrived. */
    perform(task: Task) {
      if (tag) {
        task(tag);
      } else if (gate.active || !wasGranted) {
        waiting.push(task);
      }
    },
    /** Pass the LO object once it is complete, even when consent comes later. */
    ready(task: (api: LuckyOrangeApi) => void) {
      if (tag) {
        task(lo);
      } else {
        readyTasks.push(task);
      }
    },
  };
};
export type Client = ReturnType<typeof createClient>;
