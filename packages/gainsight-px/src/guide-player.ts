import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";

import type { EngagementTools } from "./engagement-tools.js";
import type { Engagement } from "./engagement.js";
import { GuideHotspot } from "./guide-hotspot.js";
import { GuideMemory, handOverGuide } from "./guide-memory.js";
import type { GuideOverlay } from "./guide-overlay.js";
import { GuidePopup } from "./guide-popup.js";
import { elsewhere, GuideRoutes, resolved } from "./guide-routes.js";
import type { Shown, StepMoves, StepScene } from "./guide-scene.js";
import { needsScroll, scrollTime, scrollToElement } from "./guide-scroll.js";
import { lookForElement } from "./guide-search.js";
import type { GuideStep } from "./guide-steps.js";
import {
  branchOf,
  canPutOff,
  isBranching,
  isLastStep,
  isMapped,
  linkedBefore,
  linkedFrom,
  stepsOf,
} from "./guide-steps.js";
import { pressWithEnter } from "./tabbing.js";

const type = "IN_APP_GUIDE";
const resumeDelay = 1000;

/** Leads people through the steps of one guide. */
export class GuidePlayer implements StepMoves {
  #current = 0;
  #next = 0;
  #previous = -1;
  #shown: Shown | undefined;
  /** Ends when another step begins or the guide is over. */
  #search = new AbortController();
  readonly #controller = new AbortController();
  readonly #engagement: Engagement;
  readonly #memory: GuideMemory;
  readonly #overlay: GuideOverlay;
  readonly #reported = new Set<string>();
  readonly #routes: GuideRoutes;
  readonly #steps: GuideStep[];
  readonly #tools: EngagementTools;
  constructor(
    engagement: Engagement,
    overlay: GuideOverlay,
    tools: EngagementTools
  ) {
    this.#engagement = engagement;
    this.#overlay = overlay;
    this.#tools = tools;
    this.#steps = stepsOf(engagement);
    this.#memory = new GuideMemory(tools.store);
    this.#routes = new GuideRoutes(tools.host.settings);
  }
  get step() {
    return this.#steps[this.#current];
  }
  /** Ends with the step, and when PX stops. */
  get #stepSignal() {
    return AbortSignal.any([this.#search.signal, this.#tools.host.signal]);
  }
  get #signal() {
    return AbortSignal.any([this.#controller.signal, this.#tools.host.signal]);
  }
  /** Begin, or go on where another page left the guide. */
  start() {
    pressWithEnter(this.#signal);
    this.#overlay.swallow(this.#signal);
    const place =
      this.#memory.step ?? String(this.#engagement.content.startStepId ?? "");
    if (place) {
      this.#next = this.#steps.findIndex(({ id }) => id === place);
      this.#previous = this.#next - 1;
    } else {
      this.#memory.start = window.location.href;
    }
    this.#memory.forgetPlace();
    return () => this.#advance(place ? resumeDelay : 0);
  }
  /** Take the current step away before another one shows. */
  #clearStep() {
    this.#search.abort();
    this.#search = new AbortController();
    const shown = this.#shown;
    this.#shown = undefined;
    shown?.close(true);
  }
  #closeStep() {
    this.#search.abort();
    const shown = this.#shown;
    this.#shown = undefined;
    shown?.close(false);
  }
  #end(isAlwaysTold: boolean, last: GuideStep | undefined) {
    this.#closeStep();
    this.#tools.finish(type);
    const isEnding = last?.navigation.nextButtonAction === "END_GUIDE";
    if (last?.type === "HOTSPOT" && (isAlwaysTold || isEnding)) {
      this.#tools.host.hub.emit("engagementClosed");
    }
  }
  /** Show the next step that has a place on the page. */
  #advance(delay = 0) {
    const last = this.step;
    const before = this.#previous;
    this.#previous = this.#next;
    this.#current = this.#next;
    this.#clearStep();
    this.#current = linkedFrom(this.#steps, this.#current);
    const { step } = this;
    if (!step) {
      this.#end(true, last);
      return;
    }
    this.#next = linkedFrom(this.#steps, this.#current + 1);
    this.#draw(step, delay, () => {
      if (isBranching(step)) {
        this.#previous = before;
        this.#skipTo(delay);
      } else {
        this.#advance(delay);
      }
    });
  }
  /** Show a step, or do something else when its element is missing. */
  #draw(step: GuideStep, delay: number, onSkipped: () => void) {
    const { host } = this.#tools;
    const signal = this.#stepSignal;
    const search = () =>
      lookForElement(step, {
        onFound: (element) => {
          if (element || !isMapped(step)) {
            this.#show(step, element);
          } else if (step.fields.skippable) {
            onSkipped();
          } else {
            this.#giveUp();
          }
        },
        onMissing: (time) => this.#reportMissing(step, time),
        settings: host.settings,
        signal,
      });
    if (delay > 0 || isMapped(step)) {
      later(signal, delay, search);
    } else {
      search();
    }
  }
  #giveUp() {
    this.#overlay.hide();
    this.#closeStep();
    this.#tools.host.hub.emit("engagementClosed");
    this.#tools.finish(type);
  }
  #reportMissing({ fields, id }: GuideStep, time: number) {
    const selector = String(fields.cssSelector ?? "");
    if (fields.skippable || this.#reported.has(selector)) {
      return;
    }
    this.#reported.add(selector);
    const { id: guide } = this.#engagement;
    this.#tools.reporter.fail({
      engagementErrorData: {
        engagementId: guide,
        engagementType: type,
        mappedElementId: selector,
        stepId: id,
      },
      entityId: guide,
      errorType: "ENGAGEMENT_MISSING_ELEMENT",
      exceptionDetails: `element is not found after: ${time}`,
      flowType: "ENGAGEMENT",
    });
  }
  #show(step: GuideStep, element: Element | undefined) {
    this.#clearStep();
    const { settings } = this.#tools.host;
    const show = () => {
      const scene: StepScene = {
        element,
        engagement: this.#engagement,
        index: this.#current,
        isLast: isLastStep(this.#steps, step, this.#next),
        moves: this,
        onClosing: (isSilent) => this.#onClosing(isSilent),
        overlay: this.#overlay,
        routes: this.#routes,
        step,
        steps: this.#steps,
        tools: this.#tools,
      };
      this.#shown =
        step.type === "HOTSPOT" && element
          ? new GuideHotspot(scene, element)
          : new GuidePopup(scene);
    };
    if (element && step.fields.autoScroll && needsScroll(element)) {
      scrollToElement(element, settings);
      later(this.#stepSignal, scrollTime, show);
    } else {
      show();
    }
  }
  #onClosing(isSilent: boolean) {
    if (isSilent) {
      return;
    }
    this.#shown = undefined;
    this.#tools.finish(type);
    this.#tools.host.hub.emit("engagementClosed");
  }
  /** Go to a step that is not simply the next one. */
  #jump(target: string, delay = 0, wasSkipped = false) {
    this.#clearStep();
    if (!wasSkipped) {
      this.#previous = this.#current;
    }
    const last = this.step;
    this.#current = linkedFrom(
      this.#steps,
      this.#steps.findIndex(({ id }) => id === target)
    );
    const { step } = this;
    if (!step) {
      this.#end(false, last);
      return;
    }
    this.#next = linkedFrom(this.#steps, this.#current + 1);
    this.#draw(step, delay, () => {
      if (isBranching(step)) {
        this.#skipTo(delay);
      } else {
        this.#advance(delay);
      }
    });
    const before = this.#steps[this.#previous];
    if (before) {
      this.#memory.noteBranch(step.id, before.id);
    }
  }
  #skipTo(delay: number) {
    const { step } = this;
    const target = step && branchOf(step, "TOOLTIP_NOT_FOUND");
    if (target) {
      this.#jump(target, delay, true);
    } else {
      this.#advance(delay);
    }
  }
  #followBranch(delay = 0) {
    const { step } = this;
    if (!step || !isBranching(step)) {
      this.#advance(delay);
      return;
    }
    const target =
      branchOf(step, "STANDARD_NAVIGATION") ?? this.#steps[this.#next]?.id;
    if (target) {
      this.#jump(target, delay);
    }
  }
  take(button: string) {
    const { step } = this;
    const target = step && branchOf(step, "CUSTOM_BUTTON", button);
    if (target) {
      this.#jump(target);
    } else {
      this.#advance();
    }
  }
  /** Leave for another page, where the guide goes on. */
  #leaveFor(target: string, step: GuideStep, isNewTab: boolean) {
    this.#routes.clear();
    const address = this.#routes.continued(target, this.#engagement);
    const next = this.#steps[this.#current + 1];
    if (
      address !== window.location.href &&
      step.sequence < step.total - 1 &&
      next
    ) {
      this.#keepPlace(step, next);
      if (isNewTab) {
        handOverGuide();
        this.#dismiss();
      }
    }
    return address;
  }
  #keepPlace(step: GuideStep, next: GuideStep) {
    const { settings, visitor } = this.#tools.host;
    this.#memory.keepPlace(
      step.id,
      next.id,
      this.#engagement.id,
      settings.is("crossProductEngagement") ? visitor.facts : undefined
    );
  }
  forward() {
    const { step } = this;
    if (!step) {
      return;
    }
    const { nextButtonAction, nextStepUrl, openInNewTab } = step.navigation;
    const target =
      nextButtonAction === "REDIRECT" ? elsewhere(nextStepUrl) : "";
    if (target) {
      const isNewTab = Boolean(openInNewTab);
      this.#routes.go(this.#leaveFor(target, step, isNewTab), {
        isNewTab,
        isReplacing: this.#routes.isInPage,
        onArrived: () => this.#advance(),
      });
    } else if (nextButtonAction === "GO_TO_STEP") {
      this.#followBranch();
    } else if (nextButtonAction === "END_GUIDE") {
      this.#end(false, step);
    } else {
      this.#advance();
    }
  }
  next(action: Fields) {
    const { step } = this;
    const target =
      action.onNavigationNextAction === "URL_REDIRECTION"
        ? elsewhere(action.url)
        : "";
    if (!step || !target) {
      this.#advance();
      return;
    }
    const isNewTab = Boolean(action.openNewTab);
    this.#routes.go(this.#leaveFor(target, step, isNewTab), { isNewTab });
  }
  pass() {
    const { step } = this;
    if (!step) {
      return;
    }
    const { nextButtonAction, nextStepTrigger, nextStepUrl, openInNewTab } =
      step.navigation;
    const isNewTab = Boolean(openInNewTab);
    const goOn = () => {
      if (nextButtonAction === "GO_TO_STEP") {
        this.#followBranch(resumeDelay);
      } else if (nextButtonAction === "END_GUIDE") {
        this.#end(false, step);
      } else {
        this.#advance(resumeDelay);
      }
    };
    const isLeaving =
      nextStepTrigger !== "ELEMENT_HOVER" &&
      Boolean(nextStepUrl) &&
      (nextButtonAction === "SHOW_ON_NEXT_PAGE" ||
        (nextButtonAction === "REDIRECT" &&
          nextStepUrl !== window.location.href));
    if (!isLeaving) {
      goOn();
      return;
    }
    const next = this.#steps[this.#current + 1];
    if (next) {
      this.#keepPlace(step, next);
      if (isNewTab) {
        handOverGuide();
        this.#dismiss();
      }
    }
    if (nextButtonAction === "REDIRECT") {
      const target = resolved(nextStepUrl);
      this.#routes.go(
        next ? this.#routes.continued(target, this.#engagement) : target,
        { isNewTab, isReplacing: this.#routes.isInPage, onArrived: goOn }
      );
    }
  }
  previous(usesHistory: boolean) {
    const { step } = this;
    const place = step && this.#memory.previousOf(step.id);
    if (usesHistory || !place) {
      if (usesHistory) {
        window.history.back();
      }
      this.#goBack();
      return;
    }
    this.#memory.forgetPlace();
    this.#memory.step = place.id;
    this.#routes.clear();
    if (place.address === window.location.href) {
      this.#goBack();
      return;
    }
    this.#routes.go(
      this.#routes.returning(place.address, this.#engagement.id),
      {
        isReplacing: this.#routes.isInPage,
        onArrived: () => this.#goBack(),
      }
    );
  }
  #goBack() {
    const { step } = this;
    const source = step && this.#memory.branchBefore(step.id);
    if (step && source) {
      this.#returnTo(source, step.id);
      return;
    }
    const wanted = linkedBefore(this.#steps, this.#current - 1);
    const target = this.#steps[wanted];
    if (!target) {
      return;
    }
    this.#next = this.#current;
    this.#current = wanted;
    this.#previous = linkedBefore(this.#steps, wanted - 1);
    this.#drawBefore(target, () => this.#goBack());
  }
  /** Go back to the step that a branch started from. */
  #returnTo(source: string, from: string) {
    const start = this.#steps.findIndex(({ id }) => id === source);
    this.#previous = start;
    this.#next = start + 1;
    this.#current = linkedBefore(this.#steps, start);
    const { step } = this;
    if (step) {
      this.#drawBefore(
        step,
        () => this.#goBack(),
        () => this.#memory.forgetBranch(from)
      );
    }
  }
  #drawBefore(step: GuideStep, onMissing: () => void, onFound?: () => void) {
    lookForElement(step, {
      onFound: (element) => {
        if (element || !isMapped(step)) {
          onFound?.();
          this.#show(step, element);
        } else {
          onMissing();
        }
      },
      onMissing: (time) => this.#reportMissing(step, time),
      settings: this.#tools.host.settings,
      signal: this.#stepSignal,
    });
  }
  startOver(isReplacing: boolean) {
    const { start = "" } = this.#memory;
    const reset = () => {
      this.#next = 0;
      this.#previous = -1;
      this.#current = 0;
    };
    if (start === window.location.href) {
      reset();
      this.#advance();
      return;
    }
    const isStaying = this.#routes.staysOn(start);
    this.#routes.go(this.#routes.continued(start, this.#engagement), {
      isReplacing,
      onArrived: () => {
        if (isStaying) {
          reset();
        }
        this.#advance();
      },
    });
  }
  /** A guide of one step counts as completed only when people close it. */
  #completeSingle() {
    if (this.#steps.length === 1 && canPutOff(this.#engagement)) {
      this.#tools.reporter.progress(this.#engagement, 2);
    }
  }
  close() {
    this.#completeSingle();
    this.stop();
  }
  stop() {
    this.#dismiss();
    this.#followClosing();
  }
  leave() {
    this.#completeSingle();
    this.#overlay.hide();
    this.#memory.forget();
    this.#tools.finish(type);
    this.#followClosing();
  }
  /** End the guide without leading people anywhere. */
  dismiss() {
    this.#dismiss();
  }
  #dismiss() {
    this.#memory.forget();
    this.#tools.finish(type);
    this.#closeStep();
    this.#controller.abort();
  }
  /** Lead people to the page that the account chose for the end. */
  #followClosing() {
    const { content } = this.#engagement;
    const isComplete = this.#current >= this.#steps.length - 1;
    const action = isComplete
      ? content.completionClosingAction
      : content.interruptClosingAction;
    const address = elsewhere(
      isComplete
        ? content.completionClosingRedirectUrl
        : content.interruptClosingRedirectUrl
    );
    if (
      address &&
      (action === "REDIRECT" || (action === "REPLACE" && isComplete))
    ) {
      this.#routes.go(address, {
        isReplacing: isComplete ? action === "REPLACE" : this.#routes.isInPage,
      });
    }
  }
}
