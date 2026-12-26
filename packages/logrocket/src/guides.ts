import { later } from "@ownside/core/client";

import { isTargeted, readGuides } from "./guide-model.js";
import type { Guide } from "./guide-model.js";
import {
  createGuideStates,
  createGuideStorage,
  sameIdentity,
} from "./guide-state.js";
import { createGuideSteps } from "./guide-steps.js";
import { createGuideTriggers } from "./guide-triggers.js";
import { createGuideView } from "./guide-view.js";
import type { GuideIdentity } from "./identity.js";
import { arrayOf, isBoolean, itemsOf, member, stringOf } from "./items.js";
import type { Item, Items } from "./items.js";
import type { EventObserver, Sink } from "./sink.js";

const modes = ["disabled", "enabled", "local", "shadow"] as const;
export type GuideMode = (typeof modes)[number];
export const readGuideMode = (value: Item) => {
  const name = stringOf(value);
  return modes.find((mode) => mode === name);
};
const longestRetry = 30_000;

export interface Guides {
  observer: EventObserver;
  reset: () => void;
  setGuides: (guides: Item[], mode: GuideMode) => void;
  shutdown: () => void;
  store: () => Items;
  switchIdentity: (identity: GuideIdentity) => void;
}
interface GuidesOptions {
  /** The page address can bring texts of its own for a preview. */
  allowsPreview: boolean;
  identity: GuideIdentity;
  /** Runs once the guides know their state and can follow events. */
  onReady: () => void;
  /** Ask the server for the state. Undefined means that it did not answer. */
  readState: (
    identity: GuideIdentity,
    guideIDs: string[]
  ) => Promise<Item | undefined>;
  signal: AbortSignal;
  sink: Sink;
  /** What the previous page of this tab stored. */
  stored: Item;
}

const readTargeting = (value: Item) =>
  Object.fromEntries(
    Object.entries(itemsOf(value)).filter((entry): entry is [string, boolean] =>
      isBoolean(entry[1])
    )
  );
/** The server answers with a list of messages. */
const readAnswer = (reply: Item | undefined) => {
  if (!Array.isArray(reply)) {
    throw new TypeError("LogRocket: The guide state could not be read.");
  }
  const dataOf = (type: string) =>
    member(
      reply.find((message) => member(message, "type") === type),
      "data"
    );
  const state = dataOf("GUIDE_STATE");
  return {
    mode: readGuideMode(member(dataOf("CONFIGURE_GUIDE_STATE"), "mode")),
    states:
      member(state, "version") === 1 ? member(state, "states") : undefined,
  };
};

/** Show the guides and surveys of the dashboard, and keep their progress per user. */
export const createGuides = ({
  allowsPreview,
  identity: initialIdentity,
  onReady,
  readState,
  signal,
  sink,
  stored,
}: GuidesOptions): Guides => {
  const search = new URLSearchParams(location.search);
  const previewID = search.get("logrocket_survey_preview") || undefined;
  const storage = createGuideStorage(initialIdentity.appID);
  const states = createGuideStates(storage, sink, initialIdentity);
  const triggers = createGuideTriggers(signal);
  let targeting = readTargeting(member(stored, "targetingState"));
  let identity = initialIdentity;
  let mode: GuideMode =
    readGuideMode(member(stored, "guideStateMode")) ?? "disabled";
  let guides: Guide[] = [];
  /** Guides that are not shown keep their progress too. */
  let received: Guide[] = [];
  let isConfigured = false;
  let isPreview = false;
  let isReady = false;
  let presentation: "current" | "legacy" | "paused" = "paused";
  /** The anonymous visitor whose progress the user takes over. */
  let carriedOver: GuideIdentity | undefined;
  /** Answers for an identity that has changed since are ignored. */
  let generation = 0;
  let isReading = false;
  let attempts = 0;
  let cancelRetry: (() => void) | undefined;
  let visibility: AbortController | undefined;

  const isTracked = () => !isPreview && mode !== "disabled";
  const isCurrent = () => presentation === "current";
  const wantsCurrent = () =>
    !isPreview && (mode === "enabled" || mode === "local");
  const needsServer = () =>
    isTracked() && mode !== "local" && received.length > 0;
  const view = createGuideView(sink, signal);
  const steps = createGuideSteps({
    isCurrent,
    isTracked,
    previewID,
    signal,
    sink,
    states,
    storage,
    triggers,
    view,
  });
  const shownIDs = () => guides.map(({ uuid }) => uuid);
  const allIDs = () => [...new Set(received.map(({ uuid }) => uuid))];

  const markReady = () => {
    if (!isReady) {
      isReady = true;
      onReady();
    }
  };
  const pause = () => {
    steps.pause();
    presentation = "paused";
  };
  const activate = (usesCurrent = wantsCurrent()) => {
    presentation = usesCurrent ? "current" : "legacy";
    steps.activate(isReady);
    markReady();
  };
  const fitsMode = () =>
    presentation === (wantsCurrent() ? "current" : "legacy");
  const migrate = () =>
    states.migrate(
      allIDs(),
      new Map(
        received.map((guide) => [
          guide.uuid,
          guide.steps.map(({ uuid }) => uuid),
        ])
      )
    );
  const carryOver = () => {
    if (carriedOver) {
      states.merge(carriedOver, identity, allIDs());
      carriedOver = undefined;
    }
  };
  const stopRetrying = () => {
    cancelRetry?.();
    cancelRetry = undefined;
    visibility?.abort();
    visibility = undefined;
  };
  const forgetRequest = () => {
    generation += 1;
    isReading = false;
    stopRetrying();
    attempts = 0;
  };

  // The functions below start one another, so they live on one object.
  const flow = {
    apply(reply: Item | undefined) {
      const answer = readAnswer(reply);
      mode = answer.mode ?? mode;
      if (mode === "disabled" || mode === "local") {
        stopRetrying();
        attempts = 0;
        if (!fitsMode()) {
          flow.initialize();
        }
        return;
      }
      if (!Array.isArray(answer.states)) {
        throw new TypeError("LogRocket: The guide state is incomplete.");
      }
      states.load(identity, shownIDs());
      migrate();
      states.reconcile(arrayOf(answer.states), shownIDs());
      carryOver();
      stopRetrying();
      attempts = 0;
      if (!fitsMode()) {
        activate();
      }
    },
    initialize() {
      if (!isTracked()) {
        activate(false);
        return;
      }
      states.load(identity, shownIDs());
      if (mode !== "enabled") {
        migrate();
      }
      if (!needsServer()) {
        carryOver();
        activate();
        return;
      }
      if (mode === "shadow") {
        activate(false);
      } else {
        pause();
      }
      void flow.read();
    },
    async read() {
      if (isPreview || isReading) {
        return;
      }
      isReading = true;
      const startedIn = generation;
      const isLatest = () => startedIn === generation && !signal.aborted;
      try {
        const reply = await readState(identity, shownIDs());
        if (isLatest()) {
          flow.apply(reply);
        }
      } catch {
        if (isLatest()) {
          markReady();
          flow.retry();
        }
      }
      if (isLatest()) {
        isReading = false;
      }
    },
    /** Ask again after a growing pause, or when the visitor returns to the page. */
    retry() {
      if (cancelRetry || !isTracked() || mode === "local") {
        return;
      }
      const delay = Math.min(1000 * 2 ** attempts, longestRetry);
      attempts += 1;
      const again = () => {
        cancelRetry = undefined;
        void flow.read();
      };
      cancelRetry = later(signal, delay, again);
      if (visibility) {
        return;
      }
      visibility = new AbortController();
      document.addEventListener(
        "visibilitychange",
        () => {
          if (document.visibilityState === "visible") {
            cancelRetry?.();
            again();
          }
        },
        { signal: AbortSignal.any([signal, visibility.signal]) }
      );
    },
  };
  /** The dashboard previews texts that are not saved yet through the address. */
  const showPreview = () => {
    const texts = search.getAll("logrocket_preview");
    const [feedback, rating] = texts;
    if (!allowsPreview || feedback === undefined || texts.includes("")) {
      return false;
    }
    view.showPreview({
      feedback,
      isPersistent: search.get("is_persistent_preview") === "true",
      placement: search.get("survey_placement") || "bottom_left",
      rating,
    });
    return true;
  };

  return {
    observer: { isReady: () => isReady, observe: triggers.observe },
    reset() {
      forgetRequest();
      pause();
      triggers.reset();
      steps.configure([]);
      guides = [];
      received = [];
      isConfigured = false;
      targeting = {};
      isReady = false;
      carriedOver = undefined;
    },
    setGuides(values, nextMode) {
      if (isConfigured) {
        return;
      }
      if (showPreview()) {
        markReady();
        return;
      }
      isPreview = previewID !== undefined;
      mode = nextMode;
      received = readGuides(values);
      isConfigured = true;
      guides = received.filter(
        (guide) => guide.uuid === previewID || isTargeted(guide, targeting)
      );
      steps.configure(guides);
      flow.initialize();
    },
    shutdown() {
      generation += 1;
      isReading = false;
      stopRetrying();
      pause();
    },
    store() {
      this.shutdown();
      return {
        guideStateMode: mode,
        guides: guides.map(({ source }) => source),
        targetingState: { ...targeting },
      };
    },
    switchIdentity(next) {
      if (sameIdentity(identity, next)) {
        return;
      }
      const previous = identity;
      identity = next;
      forgetRequest();
      if (wantsCurrent()) {
        pause();
      }
      states.load(next, shownIDs());
      carriedOver =
        previous.scope === "anonymous" && next.scope === "identified"
          ? previous
          : undefined;
      if (!isConfigured || !isTracked()) {
        return;
      }
      if (mode !== "enabled") {
        migrate();
      }
      if (needsServer()) {
        void flow.read();
      } else {
        carryOver();
        activate();
      }
    },
  };
};
