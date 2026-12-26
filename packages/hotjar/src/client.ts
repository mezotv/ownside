import { consentGate } from "@ownside/core/client";
import { whenParsed } from "@ownside/core/page";
import { numberOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { forgetVisitor } from "./forget.js";
import { copySettings, fetchSettings, readSettings } from "./settings.js";
import type { HotjarSettings, Site } from "./settings.js";
import type { LabelOptions } from "./surveys/labels.js";
import { defaultHosts, startTag } from "./tag.js";
import type { HotjarCommand, HotjarHosts, HotjarTag } from "./tag.js";

const bots =
  /bot|google|headless|baidu|bing|msn|teoma|slurp|yandex|phantomjs|pingdom|facebook|cispa|bytespider/iu;

export interface HotjarOptions {
  /** Defaults to true. Pass false until the visitor agrees to recording. */
  consent?: boolean;
  hosts?: Partial<HotjarHosts>;
  /** Replacements for the texts of surveys, by language, such as `en` or `pt_BR`. */
  labels?: LabelOptions;
  /** Without settings, the client downloads them and reads them as data. */
  settings?: HotjarSettings;
  siteId: number;
  /** The snippet version, which Hotjar calls hjsv. */
  version?: number;
}
export interface ClientOptions extends HotjarOptions {
  /** Site IDs of other Hotjar tags that ran on this page. */
  others?: readonly number[];
  /** Settings that the page already holds, still to be checked. */
  pageSettings?: Fields | undefined;
  /** Runs the tag on the page. */
  run?: typeof startTag;
}

/** Hotjar serves neither bots nor pages without encryption. */
const isSupported = () =>
  location.protocol !== "http:" && !bots.test(navigator.userAgent);

export const createClient = ({
  consent = true,
  hosts,
  labels,
  others = [],
  pageSettings,
  run: runTag = startTag,
  settings,
  siteId,
  version = 6,
}: ClientOptions) => {
  if (!Number.isInteger(siteId) || siteId <= 0) {
    throw new TypeError("Expected a Hotjar site ID");
  }
  let waiting: HotjarCommand[] = [];
  let wasGranted = false;
  let tag: HotjarTag | undefined;
  let announceReady: (() => void) | undefined;
  let starting: Promise<void> = Promise.resolve();

  const loadSite = (signal: AbortSignal): Promise<Site | undefined> | Site => {
    if (settings) {
      return copySettings(settings);
    }
    if (pageSettings && numberOf(pageSettings.site_id) === siteId) {
      return readSettings(pageSettings);
    }
    return fetchSettings(siteId, version, signal).then(
      (raw) => raw && readSettings(raw)
    );
  };
  const perform = (command: HotjarCommand) => {
    if (tag) {
      tag.perform(command);
    } else {
      waiting.push(command);
    }
  };
  const run = (signal: AbortSignal, site: Site) =>
    whenParsed(signal, () => {
      tag = runTag(signal, {
        hosts: { ...defaultHosts, ...hosts },
        labels,
        others,
        perform,
        site,
        version,
      });
      announceReady?.();
      const commands = waiting;
      waiting = [];
      for (const command of commands) {
        tag?.perform(command);
      }
      tag?.announce();
    });
  const start = (signal: AbortSignal) => {
    if (!isSupported()) {
      return;
    }
    const site = loadSite(signal);
    if (site instanceof Promise) {
      starting = (async () => {
        try {
          const loaded = await site;
          if (loaded && !signal.aborted) {
            run(signal, loaded);
          }
        } catch {
          // Without settings Hotjar cannot run.
        }
      })();
    } else {
      run(signal, site);
    }
  };
  const gate = consentGate((signal) => {
    wasGranted = true;
    signal.addEventListener(
      "abort",
      () => {
        tag = undefined;
        waiting = [];
      },
      { once: true }
    );
    start(signal);
  });
  gate.consent(consent);

  return {
    /** Recording starts when this becomes true and stops when it becomes false. */
    consent(granted: boolean) {
      const isWithdrawal = gate.active && !granted;
      gate.consent(granted);
      if (isWithdrawal) {
        forgetVisitor(siteId);
      }
    },
    dispose() {
      wasGranted = true;
      waiting = [];
      gate.dispose();
    },
    /** Send the collected events now and wait for the uploads. */
    async flush() {
      await starting;
      await tag?.flush();
    },
    get inSample() {
      return tag?.inSample;
    },
    /** Call this each time that the tag has started. */
    onReady(task: () => void) {
      announceReady = task;
    },
    /** Run now, or as soon as the first consent and the settings have arrived. */
    perform(command: HotjarCommand) {
      if (gate.active || !wasGranted) {
        perform(command);
      }
    },
  };
};
export type Client = ReturnType<typeof createClient>;
