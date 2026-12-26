import type { Fields } from "@ownside/core/values";

export type SeenState =
  | "active"
  | "advanced"
  | "dismissed"
  | "notSeen"
  | "snoozed";

/** What a visitor did with a step. The server knows it, and so does this browser. */
export interface Progress {
  destinationStepId?: string | null | undefined;
  dismissCount?: number | undefined;
  lastSeenAt?: number | undefined;
  seenReason?: string | undefined;
  seenState?: SeenState | undefined;
  snoozeEndTime?: number | undefined;
}
/** A step on the page. */
export interface StepView {
  /** The outermost element of the step. */
  base: HTMLElement;
  container: HTMLElement;
  /** Fit the step to its content again, after a feature changed it. */
  fit: () => void;
  /** Put it back in its place after a scroll or a change of the page. */
  place: () => void;
  /** Measure it again, for example after the window changed its size. */
  redraw: () => void;
  remove: () => void;
}
export interface Step {
  attributes: Fields;
  /** The nodes of the step, when they have been loaded. */
  content?: Fields | undefined;
  data: Fields;
  guide: Guide;
  id: string;
  index: number;
  isDark: boolean;
  /** Another frame of the page shows it. */
  isShownElsewhere?: boolean;
  /** Its content loads, or its delay runs. */
  isLocked: boolean;
  isRejected?: boolean;
  progress: Progress;
  /** The page asked not to show it again on this page view. */
  staysHidden: boolean;
  target?: Element | undefined;
  unlock?: (() => void) | undefined;
  view?: StepView | undefined;
}
export type Launch = "api" | "auto" | "badge" | "dom" | "form" | "launcher";
export interface Guide {
  attributes: Fields;
  /** Guides of different channels can show at the same time. */
  channel?: string | undefined;
  control: boolean;
  data: Fields;
  id: string;
  /** Another frame has the guide. This one only knows about it. */
  isFrameProxy?: boolean;
  isResourceCenterHome: boolean;
  isResourceCenterModule: boolean;
  isTraining: boolean;
  /** The visitor walks through its steps one after the other. */
  isWalkthrough: boolean;
  language?: string | undefined;
  launch: Set<string>;
  launchMethod: string;
  name: string;
  polls: Fields[];
  shownFromLink?: boolean;
  steps: Step[];
}
export interface LastStep extends Fields {
  destinationStepId?: string | null | undefined;
  guideId?: string | undefined;
  guideStepId?: string | undefined;
  isMultiStep?: boolean | undefined;
  state?: string | undefined;
  time?: number | undefined;
  visitorId?: string | undefined;
}
/** The guides of the page as every feature sees them. */
export interface GuideList {
  all: () => Guide[];
  find: (id: string | undefined) => Guide | undefined;
}
export const isShown = (step: Step) =>
  step.isLocked || step.view !== undefined || step.isShownElsewhere === true;
export const isGuideShown = (guide: Guide) =>
  guide.steps.some((step) => isShown(step));
export const isResourceCenter = (guide: Guide) =>
  guide.isResourceCenterHome || guide.isResourceCenterModule;
/** What page code can use to name a step. */
export interface StepRef {
  guideId?: string;
  id?: string;
}
