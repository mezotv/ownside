import type { Fields, Value } from "@ownside/core/values";
import { listOf } from "@ownside/core/values";

import type { GuideBadges } from "./guide-badges.js";
import type { GuideContent } from "./guide-content.js";
import type { GuideDeck } from "./guide-deck.js";
import {
  isAnnouncement,
  isOnboarding,
  isTooltip,
  isWhatsNew,
} from "./guide-model.js";
import { allowsDevice } from "./guide-places.js";
import {
  countSeenSteps,
  countSteps,
  isControlled,
  isExpired,
  isHelperStep,
  isOutsideDates,
  isSnoozed,
  nextStep,
  wasSeen,
} from "./guide-timing.js";
import type {
  Guide,
  LastStep,
  StepRef,
  SeenState,
  Step,
} from "./guide-types.js";
import { isGuideShown, isShown } from "./guide-types.js";
import { guideSignature, signatureOf } from "./guide-validation.js";
import { fieldsAt } from "./paths.js";

export interface HideOptions {
  /** Do not show the guide again on this page view. */
  stayHidden?: boolean;
}
/** A step as the page sees it. Data of the server is there under its own names. */
export interface StepHandle {
  advance: () => void;
  readonly attributes: Fields;
  canShow: () => boolean;
  canShowOnPage: () => boolean;
  readonly content: Value;
  dismiss: () => void;
  readonly dismissCount: number | undefined;
  /** The element of the page, or the badge, that the step shows at. */
  readonly element: Element | null;
  fetchContent: () => Promise<void>;
  getGuide: () => GuideHandle;
  readonly guide: GuideHandle;
  readonly guideId: string;
  /** The element of the step while it shows. */
  readonly guideElement: HTMLElement | undefined;
  hasBeenControlled: () => boolean;
  hasBeenSeen: () => boolean;
  hide: (options?: HideOptions) => void;
  readonly id: string;
  isLocked: () => boolean;
  isRendered: () => boolean;
  isShown: () => boolean;
  isSnoozed: () => boolean;
  isTooltip: () => boolean;
  readonly lastSeenAt: number | undefined;
  /** Keep the step from showing until `unlock`. */
  lock: () => void;
  /** Does nothing, as in the original. Steps follow their element by themselves. */
  reposition: () => void;
  readonly seenReason: string | undefined;
  readonly seenState: SeenState | undefined;
  show: (reason?: string) => boolean;
  signature: () => Value[];
  readonly snoozeEndTime: number | undefined;
  /** The element of the page that the step belongs to. */
  readonly targetElement: Element | null;
  unlock: () => void;
}
/** A guide as the page sees it. */
export interface GuideHandle {
  readonly attributes: Fields;
  canShow: () => boolean;
  canShowOnDevice: () => boolean;
  fetchContent: () => Promise<void>;
  findStepById: (id: string) => StepHandle | undefined;
  getPositionOfStep: (step: { id: string }) => number;
  getSeenSteps: () => number;
  getTotalSteps: () => number;
  hasBeenSeen: () => boolean;
  hasGuideBeenControlled: () => boolean;
  hasLaunchMethod: (name: string) => boolean;
  hide: (options?: HideOptions) => void;
  readonly id: string;
  isAnnouncement: () => boolean;
  isComplete: () => boolean;
  isControlGroup: () => boolean;
  isExpired: () => boolean;
  isGuideSnoozed: () => boolean;
  isGuideWidget: () => boolean;
  isHelpGuide: () => boolean;
  isInProgress: () => boolean;
  isNotStarted: () => boolean;
  isOnboarding: () => boolean;
  isRendered: () => boolean;
  isShown: () => boolean;
  isWhatsNew: () => boolean;
  readonly language: string | undefined;
  launch: (reason?: string) => boolean;
  readonly launchMethod: string;
  readonly name: string;
  /** The step that a walkthrough continues with. */
  nextStep: (last?: LastStep | null) => StepHandle | null;
  outsideTimebox: () => boolean;
  placeBadge: () => void;
  searchFor: (text: string) => { field: string; guide: GuideHandle } | false;
  show: (reason?: string) => boolean;
  signature: () => Value[][];
  readonly steps: StepHandle[];
}

// oxlint-disable-next-line no-empty-function -- The original has the same function without effect.
const absent = () => {};
const contains = (text: Value, wanted: string) =>
  String(text ?? "")
    .toLowerCase()
    .includes(wanted.toLowerCase());
const isDone = ({ progress }: Step) =>
  progress.seenState === "advanced" || progress.seenState === "dismissed";

interface GuideHandlesOptions {
  badges: () => GuideBadges;
  content: GuideContent;
  deck: () => GuideDeck;
}
/** Give the page one lasting object for every guide and step. */
export const createGuideHandles = ({
  badges,
  content,
  deck,
}: GuideHandlesOptions) => {
  const guideHandles = new WeakMap<Guide, GuideHandle>();
  const stepHandles = new WeakMap<Step, StepHandle>();
  const steps = new WeakMap<object, Step>();
  const createStep = (step: Step): StepHandle => {
    const { progress } = step;
    return {
      ...step.data,
      advance: () => deck().advance(step),
      attributes: step.attributes,
      canShow: () => deck().canShow(step),
      canShowOnPage: () => deck().showsOnPage(step),
      content: step.data.content,
      dismiss: () => deck().dismiss(step),
      get dismissCount() {
        return progress.dismissCount;
      },
      get element() {
        return (step.view && step.target) ?? null;
      },
      fetchContent: () => content.fetch(step),
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      getGuide: () => handles.guide(step.guide),
      get guide() {
        // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
        return handles.guide(step.guide);
      },
      get guideElement() {
        return step.view?.base;
      },
      guideId: step.guide.id,
      hasBeenControlled: () => isControlled(step),
      hasBeenSeen: () => wasSeen(step),
      hide: ({ stayHidden = false } = {}) => deck().hide(step, stayHidden),
      id: step.id,
      isLocked: () => step.isLocked,
      isRendered: () => step.view !== undefined,
      isShown: () => isShown(step),
      isSnoozed: () => isSnoozed(step),
      isTooltip: () => isTooltip(step),
      get lastSeenAt() {
        return progress.lastSeenAt;
      },
      lock() {
        step.isLocked = true;
      },
      reposition: absent,
      get seenReason() {
        return progress.seenReason;
      },
      get seenState() {
        return progress.seenState;
      },
      show: (reason = "api") => deck().showStep(step, reason),
      signature: () => signatureOf(step),
      get snoozeEndTime() {
        return progress.snoozeEndTime;
      },
      get targetElement() {
        return deck().findTarget(step) ?? null;
      },
      unlock: () => deck().unlock(step),
    };
  };
  const createGuide = (guide: Guide): GuideHandle => {
    const every = (accept: (step: Step) => boolean) =>
      guide.steps.every(accept);
    const some = (accept: (step: Step) => boolean) => guide.steps.some(accept);
    const isComplete = () => every((step) => isDone(step));
    const isInProgress = () =>
      !isComplete() &&
      some((step) => isDone(step) || step.progress.seenState === "active");
    const isWidget = () => guide.attributes.type === "launcher";
    const show = (reason = "api") => deck().start(guide, reason);
    const handle: GuideHandle = {
      ...guide.data,
      attributes: guide.attributes,
      canShow: () =>
        allowsDevice(guide) && some((step) => deck().canShow(step)),
      canShowOnDevice: () => allowsDevice(guide),
      async fetchContent() {
        await Promise.all(guide.steps.map((step) => content.fetch(step)));
      },
      findStepById(id) {
        const step = guide.steps.find((item) => item.id === id);
        // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
        return step && handles.step(step);
      },
      getPositionOfStep: ({ id }) =>
        guide.steps
          .filter((step) => !isHelperStep(step))
          .findIndex((step) => step.id === id) + 1,
      getSeenSteps: () => countSeenSteps(guide),
      getTotalSteps: () => countSteps(guide),
      hasBeenSeen: () => every((step) => wasSeen(step)),
      hasGuideBeenControlled: () => some((step) => isControlled(step)),
      hasLaunchMethod: (name) => guide.launchMethod.includes(name),
      hide: ({ stayHidden = false } = {}) =>
        deck().hideGuide(guide, stayHidden),
      id: guide.id,
      isAnnouncement: () => isAnnouncement(guide),
      isComplete,
      isControlGroup: () => guide.control,
      isExpired: () => isExpired(guide),
      isGuideSnoozed: () => some((step) => isSnoozed(step)),
      isGuideWidget: isWidget,
      isHelpGuide: () =>
        !isOnboarding(guide) && !isWhatsNew(guide) && !isWidget(),
      isInProgress,
      isNotStarted: () => !isInProgress() && !isComplete(),
      isOnboarding: () => isOnboarding(guide),
      isRendered: () => some(({ view }) => view !== undefined),
      isShown: () => isGuideShown(guide),
      isWhatsNew: () => isWhatsNew(guide),
      language: guide.language,
      /** A walkthrough starts again at its first step. `show` continues it. */
      launch(reason = "api") {
        const [first] = guide.steps;
        return guide.isWalkthrough && first
          ? deck().showStep(first, reason)
          : show(reason);
      },
      get launchMethod() {
        return guide.launchMethod;
      },
      name: guide.name,
      nextStep(last) {
        const step = nextStep(guide, last ?? undefined);
        // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
        return step ? handles.step(step) : null;
      },
      outsideTimebox: () => isOutsideDates(guide),
      placeBadge: () => badges().placeOne(guide),
      searchFor(text) {
        const tags = listOf(fieldsAt(guide.attributes, "launcher").keywords);
        if (contains(guide.name, text)) {
          return { field: "name", guide: handle };
        }
        if (tags.some((tag) => contains(fieldsAt({ tag }, "tag").text, text))) {
          return { field: "tag", guide: handle };
        }
        return some(({ data }) => contains(data.content, text))
          ? { field: "content", guide: handle }
          : false;
      },
      show,
      signature: () => guideSignature(guide),
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      steps: guide.steps.map((step) => handles.step(step)),
    };
    return handle;
  };
  const handles = {
    guide(guide: Guide): GuideHandle {
      const handle = guideHandles.get(guide) ?? createGuide(guide);
      guideHandles.set(guide, handle);
      return handle;
    },
    step(step: Step): StepHandle {
      const handle = stepHandles.get(step) ?? createStep(step);
      stepHandles.set(step, handle);
      steps.set(handle, step);
      return handle;
    },
    /** The step behind an object that the page got before. */
    stepOf: (handle: StepRef) => steps.get(handle),
  };
  return handles;
};
export type GuideHandles = ReturnType<typeof createGuideHandles>;
