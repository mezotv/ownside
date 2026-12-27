import type { Engine } from "./engine.js";
import { matchesPattern } from "./property-match.js";
import { stored } from "./property-names.js";
import {
  activatedNames,
  combine,
  debugNames,
  isSampled,
  pastMinimum,
  pendingLabels,
} from "./replay-conditions.js";
import type {
  ReplayStatus,
  Source,
  TriggerHooks,
  TriggerKind,
  Triggers,
  TriggerState,
} from "./replay-conditions.js";
import { FlagTrigger } from "./replay-flag-trigger.js";
import type { ReplaySettings } from "./replay-settings.js";
import type { ReplayStart } from "./replay-start.js";
import { isNumber } from "./values.js";

/** One set of conditions for the whole project. */
export class ProjectTriggers implements Triggers {
  readonly #engine: Engine;
  readonly #settings: ReplaySettings;
  readonly #sessionId: () => string;
  readonly #hooks: TriggerHooks;
  readonly #flag: FlagTrigger;
  #activating = false;

  constructor({ engine, hooks, sessionId, settings }: Source) {
    this.#engine = engine;
    this.#settings = settings;
    this.#sessionId = sessionId;
    this.#hooks = hooks;
    engine.registerForSession({ [debugNames.type]: settings.matchType });
    this.#flag = new FlagTrigger(engine, settings.linkedFlag, (details) => {
      hooks.started("linked_flag_matched", details);
      hooks.activated();
    });
  }
  #state(kind: TriggerKind): TriggerState {
    const rules =
      kind === "url"
        ? this.#settings.urlTriggers
        : this.#settings.eventTriggers;
    if (rules.length === 0) {
      return "trigger_disabled";
    }
    return this.#engine.persistence.get(activatedNames[kind]) ===
      this.#sessionId()
      ? "trigger_activated"
      : "trigger_pending";
  }
  get #states() {
    return {
      event: this.#state("event"),
      flag: this.#flag.state,
      url: this.#state("url"),
    };
  }
  get #sampled() {
    const saved = this.#engine.persistence.get(stored.sampled);
    const id = this.#sessionId();
    if (saved === id) {
      return true;
    }
    return saved === `x${id}` ? false : undefined;
  }
  get status(): ReplayStatus {
    const { event, flag, url } = this.#states;
    this.#engine.registerForSession({
      [debugNames.event]: event,
      [debugNames.flag]: flag,
      [debugNames.url]: url,
    });
    const { matchAny } = this.#settings;
    const state = combine([event, url, flag], matchAny);
    const sampled = this.#sampled;
    if (matchAny && sampled) {
      return "sampled";
    }
    if (matchAny && state === "trigger_activated") {
      return "active";
    }
    if (state === "trigger_pending") {
      return "buffering";
    }
    if (sampled === false) {
      return "disabled";
    }
    return sampled ? "sampled" : "active";
  }
  get minimumDuration() {
    return this.#settings.minimumDuration;
  }
  get pending() {
    const { event, url } = this.#states;
    return combine([event, url], this.#settings.matchAny) === "trigger_pending";
  }
  get waiting() {
    const states = this.#states;
    return (["url", "event", "flag"] as const)
      .filter((kind) => states[kind] === "trigger_pending")
      .map((kind) => pendingLabels[kind]);
  }
  onPending({ projectMatches }: ReplayStart) {
    // With match-any rules, only the first surviving match can activate recording.
    for (const { kind, rule } of projectMatches.values()) {
      if (!this.pending) {
        break;
      }
      if (kind === "event") {
        this.onEvent(rule);
      } else if (
        this.#state("url") === "trigger_pending" &&
        this.#settings.urlTriggers.includes(rule)
      ) {
        this.#activate("url");
      }
    }
  }
  onUrl(url: string) {
    if (
      this.#state("url") !== "trigger_activated" &&
      this.#settings.urlTriggers.some((rule) => matchesPattern(url, rule))
    ) {
      this.#activate("url", url);
    }
  }
  onEvent(event: string) {
    if (
      this.#state("event") === "trigger_pending" &&
      this.#settings.eventTriggers.includes(event)
    ) {
      this.#activate("event", event);
    }
  }
  #activate(kind: TriggerKind, matched?: string) {
    if (this.#activating || !this.pending) {
      return;
    }
    this.#activating = true;
    try {
      this.#engine.persistence.register({
        [activatedNames[kind]]: this.#sessionId(),
      });
      this.#hooks.activated(kind);
      this.#hooks.started(`${kind}_trigger_matched`, {
        [kind === "url" ? "matchedUrl" : "matchedEvent"]: matched,
      });
    } finally {
      this.#activating = false;
    }
  }
  decide(sessionId: string) {
    const { persistence } = this.#engine;
    const { sampleRate: rate } = this.#settings;
    if (rate === undefined) {
      persistence.unregister(stored.sampled, stored.sampleRate);
      return;
    }
    const saved = persistence.get(stored.sampled);
    const previousRate = persistence.get(stored.sampleRate);
    const known = saved === sessionId || saved === `x${sessionId}`;
    const outdated =
      (isNumber(previousRate) && previousRate !== rate) ||
      (previousRate === undefined && saved === sessionId);
    const decides = !known || outdated;
    const sampled = decides ? isSampled(sessionId, rate) : saved === sessionId;
    if (decides && sampled) {
      this.#hooks.started("sampled");
    }
    persistence.register({
      [stored.sampled]: sampled ? sessionId : `x${sessionId}`,
      [stored.sampleRate]:
        previousRate === null && saved === sessionId ? null : rate,
    });
  }
  force(kind: TriggerKind | "flag" | "sampling") {
    if (kind === "flag") {
      this.#flag.seen = true;
      this.#hooks.activated("event");
      this.#hooks.started("linked_flag_overridden");
    } else if (kind === "sampling") {
      this.#engine.persistence.register({
        [stored.sampled]: this.#sessionId(),
        [stored.sampleRate]: null,
      });
      this.#hooks.activated("event");
      this.#hooks.started("sampling_overridden");
    } else {
      this.#activate(kind);
    }
  }
  forget() {
    this.#engine.persistence.unregister(
      ...Object.values(activatedNames),
      stored.sampled,
      stored.sampleRate,
      pastMinimum
    );
  }
  stop() {
    this.#flag.stop();
  }
}
