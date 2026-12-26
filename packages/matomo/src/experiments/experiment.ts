import { isCallable } from "@ownside/core/callable";

import { randomBetween } from "../plugin-host.js";
import type { Tracker } from "../tracker.js";
import type { Label } from "../types.js";
import type { AbTesting } from "./ab-testing.js";
import { noAssignments, readAssignments } from "./assignments.js";
import type { Assignments } from "./assignments.js";
import type { RedirectOptions } from "./redirect.js";
import { matchesDate, matchesTargets, parameterOf } from "./targets.js";
import type { Target } from "./targets.js";

export const originalName = "original";

/** What a variation can do when it starts. */
export interface ActivateEvent {
  /** Add CSS to the page. */
  addStyle: (css: string, nonce?: string) => HTMLStyleElement;
  experiment: Experiment;
  onReady: (task: () => void) => void;
  /** Show another page instead of this one. */
  redirect: (url: string) => void;
  type: "activate";
}
export interface Variation {
  activate: (event: ActivateEvent) => void;
  name: string;
  /** The share of visitors who see it. The others share the rest. */
  percentage?: number | string | null;
}
export interface ExperimentOptions extends RedirectOptions {
  endDateTime?: Date | string | null;
  excludedTargets?: readonly Target[] | null;
  includedTargets?: readonly Target[] | null;
  matomoTracker?: Tracker | null;
  name: string;
  /** The share of visitors who take part. */
  percentage?: number;
  piwikTracker?: Tracker | null;
  startDateTime?: Date | string | null;
  /** Return false to keep the experiment from running. */
  trigger?: () => boolean;
  variations: readonly Variation[];
}

const hasShare = ({ percentage }: Variation) =>
  Boolean(percentage) || percentage === 0 || percentage === "0";

const check = ({
  name,
  percentage = 100,
  trigger,
  variations,
}: ExperimentOptions) => {
  if (!name) {
    throw new TypeError(
      'Missing experiment name in options. Use for example {name: "MyName"}'
    );
  }
  if (!Array.isArray(variations) || variations.length === 0) {
    throw new TypeError('"variations" has to be an array');
  }
  for (const variation of variations) {
    if (!variation.name) {
      throw new TypeError("Missing variation name");
    }
    if (!isCallable(variation.activate)) {
      throw new TypeError(
        `The variation "${variation.name}" does not implement the "activate" method`
      );
    }
  }
  if (trigger && !isCallable(trigger)) {
    throw new TypeError('The "trigger" option is not a function');
  }
  if (percentage < 0 || percentage > 100) {
    throw new RangeError("percentage has to be between 0 and 100");
  }
};

/** Shows one variation of a page to a visitor and tells Matomo which one. */
export class Experiment {
  static readonly NAME_ORIGINAL_VARIATION = originalName;
  readonly #plugin: AbTesting;
  readonly #isAllowed: boolean;
  readonly name: string;
  readonly options: ExperimentOptions;
  readonly storage: Assignments;
  readonly variations: readonly Variation[];
  #forced: string | undefined;
  #isPreview = false;

  constructor(plugin: AbTesting, options: ExperimentOptions) {
    check(options);
    this.#plugin = plugin;
    this.options = options;
    this.name = options.name;
    this.variations = options.variations.some(
      ({ name }) => name === originalName
    )
      ? options.variations
      : [
          ...options.variations,
          {
            activate: () => {
              // The original page stays as it is.
            },
            name: originalName,
          },
        ];
    this.#isAllowed = plugin.isAllowed(this.#tracker);
    this.storage = this.#isAllowed ? this.#assignments() : noAssignments;
    if (this.#isAllowed) {
      this.#run();
    }
  }

  /** The visitor can withdraw consent while the experiment runs. */
  #assignments(): Assignments {
    const { get, set } = readAssignments();
    return {
      get,
      set: (...entry) => {
        if (this.#plugin.isAllowed(this.#tracker)) {
          set(...entry);
        }
      },
    };
  }

  get #tracker() {
    return this.options.piwikTracker ?? this.options.matomoTracker ?? undefined;
  }

  #run() {
    // An account can preview variations with a parameter. This is not tracked.
    const wanted = parameterOf(window.location.search, "pk_ab_test")?.split(
      ","
    );
    const preview = wanted?.find((name) => this.#find(name));
    if (preview) {
      this.#isPreview = true;
      this.forceVariation(preview);
    } else if (this.shouldTrigger()) {
      const known = this.getActivatedVariationName();
      if (known) {
        this.forceVariation(known);
      } else {
        this.selectRandomVariation();
      }
    }
  }

  #find(name: string | undefined) {
    return this.variations.find(
      (variation) => variation.name.toLowerCase() === name?.toLowerCase()
    );
  }

  trackUsedVariation(name: string) {
    if (this.#isAllowed && !this.#isPreview) {
      this.#plugin.trackEntry(this.name, name, this.#tracker);
    }
  }

  trackGoal(id: Label) {
    if (id) {
      this.#plugin.trackGoal(id, this.#tracker);
    }
  }

  /** Show a variation and remember it. */
  forceVariation(name: string) {
    if (!this.#isAllowed) {
      return;
    }
    this.#forced = name;
    this.storage.set("variation", this.name, name);
    const variation = this.#find(name);
    if (variation) {
      variation.activate(this.#plugin.createEvent(this, variation.name));
    }
    this.trackUsedVariation(name);
  }

  getActivatedVariationName() {
    const name = this.#forced || this.storage.get("variation", this.name);
    return this.#find(name) && name;
  }

  getRandomVariationName() {
    const shared = this.variations.filter(
      (variation) => !hasShare(variation)
    ).length;
    let rest = 100;
    for (const variation of this.variations) {
      rest -= hasShare(variation)
        ? Math.trunc(Number(variation.percentage))
        : 0;
    }
    const share = Math.min(Math.max(Math.round(rest / shared), 0), 100);
    const tickets = this.variations.flatMap((variation) =>
      Array.from(
        {
          length: Math.ceil(
            hasShare(variation) ? Number(variation.percentage) : share
          ),
        },
        () => variation.name
      )
    );
    return tickets[randomBetween(0, tickets.length - 1)] ?? originalName;
  }

  selectRandomVariation() {
    const name = this.getRandomVariationName();
    this.forceVariation(name);
    return name;
  }

  #isInTestGroup() {
    const known = this.storage.get("isInTestGroup", this.name);
    if (known !== undefined) {
      return known === "1";
    }
    const isIn = randomBetween(1, 100) <= (this.options.percentage ?? 100);
    this.storage.set("isInTestGroup", this.name, isIn ? "1" : "0");
    return isIn;
  }

  /** Tell if the experiment runs for this visitor on this page. */
  shouldTrigger() {
    const {
      endDateTime,
      excludedTargets,
      includedTargets,
      startDateTime,
      trigger,
    } = this.options;
    return (
      this.#plugin.isEnabled() &&
      matchesDate(new Date(), startDateTime, endDateTime) &&
      matchesTargets(includedTargets, excludedTargets, window.location) &&
      (!trigger || Boolean(trigger())) &&
      this.#isInTestGroup()
    );
  }
}
