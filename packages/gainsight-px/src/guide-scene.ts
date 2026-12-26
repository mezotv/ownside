import type { GuideMoves } from "./custom-buttons.js";
import type { EngagementTools } from "./engagement-tools.js";
import type { Engagement } from "./engagement.js";
import { publicFacts } from "./engagement.js";
import type { GuideOverlay } from "./guide-overlay.js";
import type { GuideRoutes } from "./guide-routes.js";
import type { GuideStep } from "./guide-steps.js";
import { canPutOff } from "./guide-steps.js";

/** What a step can ask of its guide. */
export interface StepMoves extends GuideMoves {
  /** The step that the guide is at. */
  readonly step: GuideStep | undefined;
  /** Forget the guide after its popup closed or while it closes. */
  leave: () => void;
  /** Go on as the next button does. */
  forward: () => void;
  /** Go on after people used the element of the step. */
  pass: () => void;
  /** Take the step away and tell the listeners of the page. */
  stop: () => void;
}
/** One step that shows now, and what it works with. */
export interface StepScene {
  element: Element | undefined;
  engagement: Engagement;
  index: number;
  isLast: boolean;
  moves: StepMoves;
  /** Runs when the popup closes. The page may already have a next step. */
  onClosing: (isSilent: boolean) => void;
  overlay: GuideOverlay;
  routes: GuideRoutes;
  step: GuideStep;
  steps: readonly GuideStep[];
  tools: EngagementTools;
}
export interface Shown {
  close: (isSilent: boolean) => void;
}
export const isSingleWithSnooze = ({ engagement, steps }: StepScene) =>
  steps.length === 1 && canPutOff(engagement);

/** Report that people saw a step, and perhaps the whole guide. */
export const reportStep = (scene: StepScene, isWaiting = false) => {
  const { engagement, isLast, step, tools } = scene;
  const { host, reporter } = tools;
  reporter.step(engagement, step);
  if (!isWaiting && (isLast || scene.steps.length === 1)) {
    reporter.progress(engagement, 2);
  }
  if (isLast) {
    host.hub.emit("engagementCompleted", publicFacts(engagement, "Completed"));
  }
};
export const trackClosed = ({ engagement, tools }: StepScene) => {
  const { host, reporter } = tools;
  if (reporter.isCompleted(engagement)) {
    host.track({
      properties: { engagementId: engagement.id },
      type: "engagementCompletedClosed",
    });
  }
};
