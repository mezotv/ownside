import { copyValue, fieldsOf, isNumber, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { matchesAddress, openAddress } from "./addresses.js";
import type { Api } from "./api.js";
import { activity, pageEvent, toActivity } from "./events.js";
import { forgetAnswers } from "./experience-actions.js";
import { targetId } from "./experience-find.js";
import type { Stored } from "./experience-navigation.js";
import {
  canStay,
  createNavigator,
  forgetStored,
  opensHere,
  reaches,
  readStored,
} from "./experience-navigation.js";
import type { ExperienceBridge, ExperienceRun } from "./experience-run.js";
import { createExperienceRun, isSameData } from "./experience-run.js";
import { readExperience } from "./experience-types.js";
import type { ActionCallback, Trait } from "./experience-types.js";
import type { Experiments } from "./experiments.js";
import type { References } from "./flow.js";
import type { Hub } from "./hub.js";
import { tab, writeTabFields } from "./keys.js";
import { saveNext } from "./runs.js";
import type { Themes } from "./themes.js";

const prefix = "v2:";
const sampleRate = 0.05;
const patience = 2;
const overlayTypes = new Set(["flow", "nps"]);
const lastEvents = new Set([
  "experience_completed",
  "experience_dismissed",
  "experience_skipped",
  "experience_snoozed",
]);

const isOverlay = ({ type }: Fields) => overlayTypes.has(String(type));
const traitsOf = (item: Value) => listOf(fieldsOf(item).traits).map(fieldsOf);
const isFloatingLaunchpad = ({ steps, type }: Fields) =>
  type === "launchpad" &&
  traitsOf(listOf(steps)[0]).some(
    (trait) => trait.type === "@appcues/floating"
  );
/** The place an embed fills. A page has room for one there. */
const placeOf = (item: Fields) => {
  const trait = traitsOf(item).find(({ type }) => type === "@appcues/inline");
  const { target } = fieldsOf(trait?.config);
  return item.type === "embed" && fieldsOf(target).selector
    ? targetId(target)
    : undefined;
};
const withoutTwins = (items: Fields[]) => [
  ...new Map(items.map((item) => [item.id, item])).values(),
];

const forgetWaiting = (id: string) => {
  if (canStay(readStored()) === id) {
    forgetStored();
  }
};
interface Running {
  data: Fields;
  run: ExperienceRun;
}
interface ExperiencesParts {
  actions: Map<string, ActionCallback>;
  api: Api;
  experiments: Experiments;
  /** What the older flows show at the moment. */
  overlay: () => "flow" | "hotspots" | undefined;
  /** Content is about to show. */
  onShow: (items: Fields[]) => void;
  /** Fetch a flow that an action will show later. */
  prefetch: (id: string) => void;
  themes: Themes;
  traits: Map<string, Trait>;
}

/** Content of Appcues' current builder: flows, surveys, banners, embeds and launchpads. */
export const createExperiences = (hub: Hub, parts: ExperiencesParts) => {
  const { api, experiments, overlay, themes } = parts;
  const { notices, signal, site } = hub;
  const navigator = createNavigator(hub);
  const running = new Map<string, Running>();
  const paused = new Map<string, Running>();
  let held: Fields[] = [];
  const mine = () => [...running.values()].map(({ data }) => data);

  const stop = (id: string) => {
    const entry = running.get(id);
    if (entry) {
      navigator.cancel(id);
      running.delete(id);
      entry.run.stop("navigation");
    }
  };
  const stopAll = (except?: string) => {
    for (const id of running.keys()) {
      if (id !== except) {
        stop(id);
      }
    }
  };
  const stopOverlays = () => {
    for (const { id } of mine().filter(isOverlay)) {
      stop(String(id));
      forgetWaiting(String(id));
    }
  };

  const settle = (name: string, { experienceId, experienceType }: Fields) => {
    const id = String(experienceId);
    if (name === "experience_started") {
      navigator.finishReturn(id);
    }
    if (!lastEvents.has(name)) {
      return;
    }
    stop(id);
    forgetWaiting(id);
    navigator.forgetAddresses(id);
    if (overlayTypes.has(String(experienceType))) {
      notices.crowded.emit(false);
    }
  };
  const bridge: ExperienceBridge = {
    getUserProfile: () => copyValue(hub.state.user),
    sendCustomEvent(name, properties) {
      navigator.report();
      hub.send({
        events: [activity(name, { ...properties, id: name })],
        trigger: true,
      });
    },
    sendEvent(name, properties) {
      const scope = String(properties.experienceId);
      const isTarget = name === "step_target_resolved";
      // Targets that were found at once are too many to report them all.
      const rate =
        isTarget && properties.status === "healthy" && !properties.waited
          ? sampleRate
          : 1;
      const { name: title, ...details } = properties;
      const event = pageEvent(`${prefix}${name}`, details, String(title));
      void hub.announce(scope, event);
      if (!isTarget || Math.random() < rate) {
        navigator.report();
        hub.send({
          events: [
            toActivity(isTarget ? { ...event, sampleRate: rate } : event),
          ],
        });
      }
      queueMicrotask(() => settle(name, properties));
    },
    showFlow({ campaignId = null, flowId, prefetch, tacticId = null, url }) {
      if (signal.aborted) {
        return;
      }
      const id = String(flowId);
      const references: References = { campaignId, tacticId };
      if (prefetch) {
        parts.prefetch(id);
        return;
      }
      if (!url || matchesAddress(location.href, String(url))) {
        notices.show.emit({ id, references });
        return;
      }
      saveNext(id, references);
      openAddress(signal, String(url));
    },
    updateUserProfile(properties) {
      if (Object.keys(properties).length > 0) {
        hub.mergeUser(properties);
        hub.send({ properties, trigger: true });
      }
    },
  };
  const start = (data: Fields, earlier?: string) => {
    // A trait of the page can withdraw consent while earlier content starts.
    if (signal.aborted) {
      return;
    }
    const id = String(data.id);
    const known = running.get(id);
    if (known && isSameData(known.data, data)) {
      return;
    }
    if (known) {
      known.data = data;
      known.run.update(readExperience(data));
      return;
    }
    forgetAnswers(id);
    const run = createExperienceRun(
      {
        accountId: site.accountId,
        actions: parts.actions,
        bridge,
        navigator,
        signal,
        themes,
        traits: parts.traits,
      },
      readExperience(data),
      () => {
        if (running.get(id)?.run === run) {
          running.delete(id);
        }
      },
      earlier
    );
    running.set(id, { data, run });
    run.start();
  };
  /** Take floating launchpads away while a flow needs the room. */
  const hold = () => {
    const found = mine().filter(isFloatingLaunchpad);
    for (const { id } of found) {
      stop(String(id));
    }
    return found;
  };
  const release = () => {
    const waiting = held;
    held = [];
    for (const data of waiting) {
      start(data);
    }
  };

  /** Report the experiment of the visitor, and show what is not held back by it. */
  const admit = (data: Fields) => {
    const id = String(data.id);
    experiments.enter("experience", id);
    if (!experiments.isControl("experience", id)) {
      start(data);
    }
  };
  const withoutTakenPlaces = (items: Fields[]) => {
    const taken = new Map<string, string>();
    for (const item of mine()) {
      const place = placeOf(item);
      if (place) {
        taken.set(place, String(item.id));
      }
    }
    return items.filter((item) => {
      const place = placeOf(item);
      const owner = place ? taken.get(place) : undefined;
      if (place && owner === undefined) {
        taken.set(place, String(item.id));
      }
      return owner === undefined || owner === item.id;
    });
  };
  const show = (items: Fields[]) => {
    parts.onShow(items);
    const overlays = items.filter(isOverlay);
    const isShown = overlays.some(
      ({ id }) => !experiments.isControl("experience", String(id))
    );
    const current = overlay();
    const isBusy = mine().some(isOverlay);
    const hasLaunchpad = items.some(({ type }) => type === "launchpad");
    const holds = hasLaunchpad && (current === "flow" || isBusy || isShown);
    const later = holds ? items.filter(isFloatingLaunchpad) : [];
    if (overlays.length > 0) {
      notices.crowded.emit(true);
    }
    const added = [...later, ...(isShown ? hold() : [])];
    if (added.length > 0) {
      held = withoutTwins([...(isBusy ? held : []), ...added]);
    }
    for (const data of withoutTakenPlaces(
      items.filter((item) => !later.includes(item))
    )) {
      admit(data);
    }
  };
  notices.crowded.on(signal, (isCrowded) => {
    if (isCrowded) {
      // An older flow is about to show. Newer content asks for room itself.
      const added = overlay() === "flow" ? hold() : [];
      if (added.length > 0) {
        held = added;
      }
    } else if (overlay() !== "flow") {
      release();
    }
  });
  const clear = () => {
    held = [];
    stopAll();
  };
  notices.cleared.on(signal, clear);
  signal.addEventListener("abort", clear, { once: true });

  const countDown = (stored: Stored) => {
    if (stored.lastCheckedUrl === location.href) {
      return true;
    }
    const { remainingPagesToCheck: left } = stored;
    const remaining = (isNumber(left) ? left : patience) - 1;
    if (remaining > 0) {
      writeTabFields(tab.experience, {
        ...stored,
        lastCheckedUrl: location.href,
        remainingPagesToCheck: remaining,
      });
      return true;
    }
    const target = String(stored.url ?? stored.urlPattern);
    hub.send({
      events: [
        activity("appcues:v2:experience_error", {
          experienceId: stored.experienceId,
          message: `Navigation target "${target}" was not reached within ${String(stored.pageCheckLimit ?? patience)} URL change(s)`,
          stepId: stored.stepId,
        }),
      ],
    });
    stop(String(stored.experienceId));
    forgetStored();
    return false;
  };

  return {
    hasOverlay: () => mine().some(isOverlay),
    /** The launchpad that is on the page. */
    launchpad: () => mine().find(({ type }) => type === "launchpad"),
    /** The visitor opened another page. A step can wait for it. */
    leavePage: () => stopAll(canStay(readStored())),
    /** Take one experience away until the page resumes it. */
    pause(id: string) {
      const entry = running.get(id);
      if (entry && !paused.has(id)) {
        stop(id);
        paused.set(id, entry);
      }
    },
    /** Start a paused experience again. */
    restart(id: string) {
      const entry = paused.get(id);
      paused.delete(id);
      if (entry) {
        start(entry.data, entry.run.instanceId);
      }
    },
    /** Continue an experience whose step belongs to this page. */
    async resume() {
      const stored = readStored();
      if (!stored?.experienceId) {
        return false;
      }
      const id = stored.experienceId;
      if (stored.navigationResolved) {
        forgetStored();
        if (!opensHere(stored)) {
          return false;
        }
      }
      if (navigator.isReturning(id)) {
        return true;
      }
      if ((stored.url || stored.urlPattern) && !reaches(stored)) {
        return countDown(stored);
      }
      if (running.has(id)) {
        return true;
      }
      const data = await api.experience(id);
      forgetStored();
      if (!data || signal.aborted) {
        return false;
      }
      start({
        ...data,
        campaignId: stored.campaignId ?? null,
        tacticId: stored.tacticId ?? null,
        traits: listOf(data.traits)
          .map(fieldsOf)
          .map((trait) =>
            trait.type === "@appcues/sequential"
              ? {
                  ...trait,
                  config: {
                    ...fieldsOf(trait.config),
                    startStepId: stored.stepId,
                  },
                }
              : trait
          ),
      });
      return true;
    },
    show,
    /** Show one experience that the page or other content asked for. */
    showOne(data: Fields, references?: References) {
      if (isOverlay(data)) {
        stopOverlays();
      }
      show([
        references
          ? {
              ...data,
              campaignId: references.campaignId ?? null,
              tacticId: references.tacticId ?? null,
            }
          : data,
      ]);
    },
    stopOverlays,
  };
};
export type Experiences = ReturnType<typeof createExperiences>;
