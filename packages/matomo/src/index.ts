import { exposeGlobal, installOnce } from "@ownside/core/client";
import { installations } from "@ownside/core/lifecycle";

import { createHandle } from "./client.js";
import type { MatomoHandle } from "./client.js";
import { createLegacyLog } from "./legacy.js";
import type { LegacyGlobals } from "./legacy.js";
import { Matomo } from "./matomo.js";
import { callsFor } from "./options.js";
import type { MatomoOptions } from "./options.js";
import { reportError } from "./page.js";
import type { Call } from "./types.js";

export { createMatomo } from "./client.js";
export type { MatomoClient, MatomoHandle } from "./client.js";
export type { MatomoOptions, MatomoPlugin } from "./options.js";
export { crashAnalytics } from "./crashes/crash-analytics.js";
export type {
  CrashAnalytics,
  ReportedError,
} from "./crashes/crash-analytics.js";
export { abTesting } from "./experiments/ab-testing.js";
export type { AbTesting } from "./experiments/ab-testing.js";
export type { ConsentSites } from "./experiments/consent.js";
export type {
  ActivateEvent,
  Experiment,
  ExperimentOptions,
  Variation,
} from "./experiments/experiment.js";
export type { Target } from "./experiments/targets.js";
export { formAnalytics } from "./forms/form-analytics.js";
export type { FormAnalytics } from "./forms/form-analytics.js";
export type { FormField } from "./forms/form-field.js";
export type { FormTracker } from "./forms/form-tracker.js";
export { mediaAnalytics } from "./media/media-analytics.js";
export type { MediaAnalytics, MediaPlayer } from "./media/media-analytics.js";
export type { MediaTracker, MediaType } from "./media/media-tracker.js";
export {
  heatmapSessionRecording,
  heatmapSessionRecordingWith,
} from "./recordings/heatmap-session-recording.js";
export type { HeatmapSessionRecording } from "./recordings/heatmap-session-recording.js";
export type { PageSettings, RecordingSettings } from "./recordings/settings.js";
export type { TrackerRecording } from "./recordings/tracker-recording.js";
export { matomoPlugins } from "./plugins.js";
export type { Matomo } from "./matomo.js";
export type { Tracker } from "./tracker.js";
export type { AttributionInfo } from "./attribution.js";
export type { ContentBlock } from "./content-blocks.js";
export type { CustomVariable, VariableScope } from "./custom-values.js";
export type { CartItem } from "./ecommerce.js";
export type { LinkType } from "./links.js";
export type { VisitorInfo } from "./visitor.js";
export type {
  CustomData,
  Done,
  Plugin,
  PluginContext,
  SendResult,
} from "./types.js";

interface Queue {
  length?: number;
  push: (...calls: Call[]) => void;
}
type Entry = Call | null | undefined;
interface Define {
  (name: string, dependencies: string[], factory: () => Matomo): void;
  amd?: object;
}
interface Globals extends Window, LegacyGlobals {
  AnalyticsTracker?: Matomo;
  Matomo?: Matomo;
  Piwik?: Matomo;
  _paq?: Entry[] | Queue;
  define?: Define;
  matomoAsyncInit?: () => void;
  matomoPluginAsyncInit?: (() => void)[];
  piwikAsyncInit?: () => void;
}
const registry = installations<Globals, MatomoHandle>();

/** Run the page's queue on the first tracker and replace it. */
const takeQueue = (host: Globals, matomo: Matomo, early: Call[]) => {
  const { _paq: queue } = host;
  const pending: Entry[] = [
    ...early,
    ...(Array.isArray(queue) ? queue.splice(0) : []),
  ];
  // Calls can queue more calls while they run.
  host._paq = pending;
  while (pending.length > 0) {
    matomo.drain(pending.splice(0));
  }
  return exposeGlobal(host, "_paq", {
    push: (...calls: Call[]) => matomo.push(...calls),
  });
};

const startPage = (host: Globals) => {
  for (const start of host.matomoPluginAsyncInit ?? []) {
    start();
  }
  host.piwikAsyncInit?.();
  host.matomoAsyncInit?.();
};

const hasCalls = (queue: Globals["_paq"]) =>
  Array.isArray(queue) && queue.length > 0;

/**
 * Expose window.Matomo and run what the page put in window._paq. Pass a site ID
 * and an address to start a tracker here when the page has no snippet.
 */
export const installMatomo = (options: MatomoOptions = {}) => {
  const host: Globals = window;
  return installOnce(registry, host, () => {
    if (host.Matomo) {
      throw new Error("Matomo is already installed");
    }
    const matomo = new Matomo();
    matomo.applyConsentOption(options.consent);
    const early = callsFor(options);
    const restores: (() => void)[] = [
      exposeGlobal(host, "Matomo", matomo),
      exposeGlobal(host, "Piwik", matomo),
    ];
    if (host.define?.amd) {
      host.define("piwik", [], () => matomo);
      host.define("matomo", [], () => matomo);
    }
    for (const plugin of options.plugins ?? []) {
      plugin(matomo);
    }
    matomo.onFirstTracker = () => {
      restores.push(takeQueue(host, matomo, early));
    };
    startPage(host);
    if (matomo.getAsyncTrackers().length === 0) {
      if (early.length > 0 || hasCalls(host._paq)) {
        matomo.addTracker();
      } else {
        restores.push(
          exposeGlobal(host, "_paq", {
            push: (...calls: Call[]) =>
              reportError(
                `Matomo has no tracker for ${String(calls[0]?.[0])}. Fill window._paq before you install Matomo, or pass options.`
              ),
          })
        );
      }
    }
    matomo.trigger("MatomoInitialized");
    matomo.initialized = true;
    if (!host.AnalyticsTracker) {
      restores.push(exposeGlobal(host, "AnalyticsTracker", matomo));
    }
    if (!host.piwik_log) {
      const log = createLegacyLog(matomo, host);
      if (log) {
        restores.push(exposeGlobal(host, "piwik_log", log));
      }
    }
    const handle = createHandle(matomo, options);
    return {
      ...handle,
      dispose() {
        handle.dispose();
        for (const restore of restores.toReversed()) {
          restore();
        }
      },
    };
  });
};
