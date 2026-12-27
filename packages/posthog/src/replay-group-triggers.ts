import type { Engine } from "./engine.js";
import { stored } from "./property-names.js";
import {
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
import type { TriggerGroup } from "./replay-settings.js";
import type { ReplayStart } from "./replay-start.js";
import {
  groupMatchKey,
  matchesGroupEvent,
  matchesGroupUrl,
} from "./replay-start.js";
import { isFlag, recordOf } from "./values.js";
import type { Properties } from "./values.js";

interface ActiveGroup {
  group: TriggerGroup;
  flag: FlagTrigger;
  sampled: boolean | undefined;
}
const groupKey = (kind: TriggerKind | "sampling", { id }: TriggerGroup) =>
  kind === "sampling"
    ? `$posthog_sr_group_sampling_${id}`
    : `$posthog_sr_group_${kind}_trigger_${id}`;

/** Several groups of conditions, each with its own sample rate and minimum length. */
export class GroupTriggers implements Triggers {
  readonly #engine: Engine;
  readonly #sessionId: () => string;
  readonly #hooks: TriggerHooks;
  readonly #groups: ActiveGroup[];

  constructor({ engine, hooks, sessionId, settings }: Source) {
    this.#engine = engine;
    this.#sessionId = sessionId;
    this.#hooks = hooks;
    this.#groups = settings.groups.map((group) => ({
      flag: new FlagTrigger(engine, group.flag, (details) => {
        hooks.started("linked_flag_matched", {
          ...details,
          group_id: group.id,
          group_name: group.name,
        });
        hooks.activated();
      }),
      group,
      sampled: undefined,
    }));
    engine.registerForSession({
      [debugNames.groups]: settings.groups.length,
      [debugNames.type]: "v2_trigger_groups",
    });
  }
  #kindState(kind: TriggerKind, group: TriggerGroup): TriggerState {
    const rules = kind === "url" ? group.urls : group.events;
    if (rules.length === 0) {
      return "trigger_disabled";
    }
    return this.#engine.persistence.get(groupKey(kind, group)) ===
      this.#sessionId()
      ? "trigger_activated"
      : "trigger_pending";
  }
  #state({ flag, group }: ActiveGroup): TriggerState {
    if (!group.events.length && !group.urls.length && !group.flag) {
      return "trigger_activated";
    }
    return combine(
      [
        this.#kindState("event", group),
        this.#kindState("url", group),
        flag.state,
      ],
      group.matchAny
    );
  }
  #in(state: TriggerState) {
    return this.#groups.filter((group) => this.#state(group) === state);
  }
  get status(): ReplayStatus {
    if (this.#in("trigger_activated").some(({ sampled }) => sampled)) {
      return "sampled";
    }
    return this.pending ? "buffering" : "disabled";
  }
  get minimumDuration() {
    const lengths = this.#in("trigger_activated")
      .map(({ group }) => group.minimumDuration)
      .filter((length) => length !== undefined);
    return lengths.length > 0 ? Math.min(...lengths) : undefined;
  }
  get pending() {
    return this.#in("trigger_pending").length > 0;
  }
  get waiting() {
    return this.#in("trigger_pending").flatMap(({ flag, group }) => {
      const states = {
        event: this.#kindState("event", group),
        flag: flag.state,
        url: this.#kindState("url", group),
      };
      return (["url", "event", "flag"] as const)
        .filter((kind) => states[kind] === "trigger_pending")
        .map((kind) => `trigger group "${group.name}": ${pendingLabels[kind]}`);
    });
  }
  get #person() {
    return recordOf(this.#engine.persistence.get(stored.personProperties));
  }
  #activate(kind: TriggerKind, group: TriggerGroup) {
    this.#engine.persistence.register({
      [groupKey(kind, group)]: this.#sessionId(),
    });
    this.#report();
    this.#hooks.activated(kind);
  }
  onUrl(url: string) {
    this.#match("url", (group) => matchesGroupUrl(group, url, this.#person));
  }
  onEvent(event: string, properties: Properties) {
    this.#match("event", (group) =>
      matchesGroupEvent(group, event, properties, this.#person)
    );
  }
  onPending({ eventGroups, urlGroups }: ReplayStart) {
    // A changed rule with the same ID must be matched again.
    if (urlGroups.size) {
      this.#match("url", (group) => urlGroups.has(groupMatchKey(group, "url")));
    }
    if (eventGroups.size) {
      this.#match("event", (group) =>
        eventGroups.has(groupMatchKey(group, "event"))
      );
    }
  }
  #match(kind: TriggerKind, matches: (group: TriggerGroup) => boolean) {
    for (const { group } of this.#groups) {
      if (
        this.#kindState(kind, group) === "trigger_pending" &&
        matches(group)
      ) {
        this.#activate(kind, group);
      }
    }
  }
  decide(sessionId: string) {
    for (const active of this.#groups) {
      const { group } = active;
      const key = groupKey("sampling", group);
      const saved = recordOf(this.#engine.persistence.get(key));
      const known =
        saved.sessionId === sessionId &&
        saved.sampleRate === group.sampleRate &&
        isFlag(saved.sampled);
      active.sampled = known
        ? saved.sampled === true
        : isSampled(sessionId + group.id, group.sampleRate);
      if (!known) {
        this.#hooks.noted("triggerGroupSamplingDecisionMade", {
          group_id: group.id,
          group_name: group.name,
          isSampled: active.sampled,
          sampleRate: group.sampleRate,
        });
      }
      this.#engine.persistence.register({
        [key]: {
          sampleRate: group.sampleRate,
          sampled: active.sampled,
          sessionId,
        },
      });
    }
    this.#report();
  }
  #report() {
    for (const { flag, group } of this.#groups) {
      this.#engine.registerForSession({
        [debugNames.event]: this.#kindState("event", group),
        [debugNames.flag]: flag.state,
        [debugNames.url]: this.#kindState("url", group),
      });
    }
    this.#engine.registerForSession({
      [debugNames.matched]: this.#in("trigger_activated").map(
        ({ group, sampled }) => ({
          id: group.id,
          matched: true,
          name: group.name,
          sampled: sampled === true,
        })
      ),
    });
  }
  /** PostHog's overrides apply to project conditions only. Groups keep their own decision. */
  force(kind: TriggerKind | "flag" | "sampling") {
    if (kind === "sampling" || kind === "flag") {
      this.#hooks.started(
        kind === "sampling" ? "sampling_overridden" : "linked_flag_overridden"
      );
    }
  }
  forget() {
    this.#engine.persistence.unregister(
      stored.sampled,
      stored.sampleRate,
      pastMinimum,
      ...this.#groups.flatMap(({ group }) =>
        (["event", "url", "sampling"] as const).map((kind) =>
          groupKey(kind, group)
        )
      )
    );
  }
  stop() {
    for (const { flag } of this.#groups) {
      flag.stop();
    }
  }
}
