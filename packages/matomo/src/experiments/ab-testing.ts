import { exposeGlobal } from "@ownside/core/client";

import type { Matomo } from "../matomo.js";
import { queueCall, runAsyncInit } from "../plugin-host.js";
import type { Tracker } from "../tracker.js";
import type { Label } from "../types.js";
import { isItpBrowser, renewAssignments } from "./assignments.js";
import { allowsExperiments, needsConsent } from "./consent.js";
import type {
  Experiment,
  ExperimentOptions,
  ActivateEvent,
} from "./experiment.js";
import { originalName } from "./experiment.js";
import { pageExperiment } from "./page-experiment.js";
import { campaignParameters, redirectUrl } from "./redirect.js";
import {
  matchesDate,
  matchesTarget,
  matchesTargets,
  parameterOf,
} from "./targets.js";
import type { Target } from "./targets.js";

interface TestingGlobals extends Window {
  matomoAbTestingCampaignUrlParamList?: string[];
}
const host = (): TestingGlobals => window;

const ignore = () => {
  // The page redirects, so the next page reports the visit.
};

/** Run A/B tests. Pages see it as Matomo.AbTesting. */
export class AbTesting {
  readonly #matomo: Matomo;
  readonly Experiment = pageExperiment(this);
  readonly target = {
    matchesDate,
    matchesTarget: (target: Target) => matchesTarget(target, window.location),
    matchesTargets: (
      included?: readonly Target[] | null,
      excluded?: readonly Target[] | null
    ) => matchesTargets(included, excluded, window.location),
  };
  #enabled = true;
  #hasEntered = false;
  #isRedirecting = false;

  constructor(matomo: Matomo) {
    this.#matomo = matomo;
  }

  /** Tell if the visitor's consent lets an experiment run. */
  isAllowed(tracker?: Tracker) {
    if (this.#matomo.signal.aborted) {
      return false;
    }
    const trackers = tracker ? [tracker] : this.#matomo.getAsyncTrackers();
    if (
      this.#matomo.requiresConsent &&
      !(trackers.length && trackers.every((entry) => entry.hasConsent()))
    ) {
      return false;
    }
    return allowsExperiments(trackers);
  }

  trackEntry(experiment: string, variation: string, tracker?: Tracker) {
    if (tracker) {
      tracker.trackEvent("abtesting", experiment, variation);
    } else {
      queueCall(this.#matomo, [
        "trackEvent",
        "abtesting",
        experiment,
        variation,
      ]);
    }
  }
  trackGoal(id: Label, tracker?: Tracker) {
    if (tracker) {
      tracker.trackGoal(id);
    } else {
      queueCall(this.#matomo, ["trackGoal", id]);
    }
  }

  readonly #addStyle = (css: string, nonce?: string) => {
    const style = document.createElement("style");
    if (nonce) {
      style.setAttribute("nonce", nonce);
    }
    style.append(css);
    document.head.append(style);
    this.#matomo.signal.addEventListener("abort", () => style.remove());
    return style;
  };

  createEvent(experiment: Experiment, variation: string): ActivateEvent {
    return {
      addStyle: this.#addStyle,
      experiment,
      onReady: (task) => this.#matomo.DOM.onReady(task),
      redirect: (url) => {
        const target = redirectUrl(
          url,
          experiment.name,
          variation,
          experiment.options,
          host().matomoAbTestingCampaignUrlParamList ?? []
        );
        for (const tracker of this.#matomo.getAsyncTrackers()) {
          Object.assign(tracker, {
            trackEvent: ignore,
            trackGoal: ignore,
            trackPageView: ignore,
          });
        }
        if (window.location.href !== target) {
          this.#isRedirecting = true;
          window.location.replace(target);
        }
      },
      type: "activate",
    };
  }

  /** Start an experiment. */
  create(options: ExperimentOptions) {
    return new this.Experiment(options);
  }

  /** Report that the visitor takes part, for tests that the server decides. */
  enter(entry?: { experiment?: string; variation?: string | null }) {
    if (entry?.experiment && this.isAllowed()) {
      this.trackEntry(entry.experiment, entry.variation || originalName);
    }
  }

  isEnabled() {
    return this.#enabled;
  }
  enable() {
    this.#enabled = true;
  }
  disable() {
    this.#enabled = false;
  }
  /** Safari forgets visitors early, which makes results less reliable. */
  disableWhenItp() {
    if (isItpBrowser()) {
      this.disable();
    }
  }

  /** A page that another page redirected to names the experiment in its address. */
  #enterFromUrl() {
    const { search } = window.location;
    const experiment = parameterOf(search, "pk_abe");
    if (
      experiment &&
      !this.#hasEntered &&
      this.#matomo.getAsyncTrackers().length > 0
    ) {
      this.#hasEntered = true;
      this.enter({ experiment, variation: parameterOf(search, "pk_abv") });
    }
  }

  start() {
    const { DOM, signal } = this.#matomo;
    runAsyncInit("AbTesting");
    DOM.onReady(() => this.#enterFromUrl());
    DOM.onLoad(() => this.#enterFromUrl());
    DOM.onReady(() => {
      setTimeout(() => {
        // Matomo's anti-flicker snippet hides the page until now.
        if (!this.#isRedirecting && !signal.aborted) {
          document.querySelector("#matomo-abtesting-hide")?.remove();
        }
      }, 0);
    });
    if (needsConsent() && this.isAllowed()) {
      renewAssignments();
    }
  }
}

/** Run experiments like Matomo's A/B Testing plugin. */
export const abTesting = (matomo: Matomo) => {
  const plugin = new AbTesting(matomo);
  matomo.AbTesting = plugin;
  const restore = exposeGlobal(host(), "matomoAbTestingCampaignUrlParamList", [
    ...campaignParameters,
  ]);
  matomo.signal.addEventListener("abort", restore);
  matomo.on("MatomoInitialized", () => plugin.start());
  if (!needsConsent() && !matomo.requiresConsent) {
    renewAssignments();
  }
};
