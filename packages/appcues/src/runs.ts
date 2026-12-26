import { every, later } from "@ownside/core/client";
import { textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { matchesAddress, openAddress } from "./addresses.js";
import { pause } from "./bus.js";
import type { Experiments } from "./experiments.js";
import type { Flow, FlowStep, References } from "./flow.js";
import {
  flowEvents,
  isAction,
  isHotspots,
  isSequential,
  isWaiting,
  referencesOf,
} from "./flow.js";
import type { Hub } from "./hub.js";
import type { Journal } from "./journal.js";
import {
  createJournal,
  forgetProgress,
  progress,
  readProgress,
} from "./journal.js";
import { saved, writeBriefly } from "./keys.js";
import { findTarget, selectorsOf } from "./locate.js";
import { nextFrame } from "./nodes.js";
import type { Theme, Themes } from "./themes.js";
import type { Timing } from "./timing.js";

/** What a step on the page can report and ask for. */
export interface StepHost {
  activate: (child: string) => void;
  /** Report the end of the step, then close it and go on. */
  complete: (endFlow?: boolean) => void;
  /** The step is in the page and laid out, but still hidden. */
  ready: () => void;
  completed: (endFlow?: boolean) => void;
  deactivate: (child: string) => void;
  end: (endFlow?: boolean) => void;
  interact: (
    child: string | undefined,
    destination: string,
    details?: Fields,
    category?: string
  ) => void;
  journal: Journal;
  nextContent: (id: string) => void;
  show: (id: string) => void;
  skip: (child: string | undefined) => void;
}
export interface StepContext {
  flow: Flow;
  host: StepHost;
  hub: Hub;
  /** Ends when the step has left the page. */
  signal: AbortSignal;
  step: FlowStep;
  theme: Theme;
}
export interface StepView {
  /** The step has been reported as shown. */
  begin?: () => void;
  /** Start to fade out. */
  leave: () => void;
  remove: () => void;
  /** Become visible, a short pause after `ready`. */
  reveal: () => void;
}
export type StepFactory = (context: StepContext) => StepView;
interface RunParts {
  experiments: Experiments;
  hub: Hub;
  themes: Themes;
  timing: Timing;
  views: Map<string, StepFactory>;
}

export type CloseReason = "clear" | "completed" | "other" | "skipped";
export interface Run {
  activatedAt: number;
  address: string;
  ended: AbortController;
  flow: Flow;
  journal: Journal;
  requestId: string | undefined;
  status: "closing" | "failed" | "idle" | "ready" | "showing";
  step?: FlowStep | undefined;
  stepEnded: AbortController;
  view?: StepView | undefined;
}
export interface StartOptions {
  address?: string;
  requestId?: string | undefined;
}

const revealDelay = 300;
const closeDuration = 500;
const retryInterval = 200;
const announceLimit = 3000;

/** The targets a step needs before it can start. */
const startTargets = (step: FlowStep) => {
  if (!isHotspots(step)) {
    return [];
  }
  return isSequential(step) ? step.children.slice(0, 1) : step.children;
};
const missingTargets = (step: FlowStep) => {
  const needed = startTargets(step);
  const errors = new Map<string, string>();
  for (const child of needed) {
    const found = findTarget(selectorsOf(child.data));
    if ("problem" in found) {
      errors.set(child.id, found.problem);
    }
  }
  const canStart = !isHotspots(step) || errors.size < needed.length;
  return { canStart, errors };
};

/** Show other content on the page that opens next. */
export const saveNext = (id: string, { campaignId, tacticId }: References) => {
  writeBriefly(saved.nextContent, id);
  writeBriefly(saved.nextCampaign, String(campaignId));
  writeBriefly(saved.nextTactic, String(tacticId));
};

/** Runs flows: at most one at a time, step after step and across pages. */
export const createRuns = ({
  experiments,
  hub,
  themes,
  timing,
  views,
}: RunParts) => {
  let current: Run | undefined;
  let attempts = new AbortController();

  const cancelAttempts = () => {
    attempts.abort();
    attempts = new AbortController();
  };
  /** Take the flow off the page at once, without an event. */
  const drop = () => {
    current?.view?.remove();
    current?.stepEnded.abort();
    current?.ended.abort();
    current = undefined;
  };
  const isActive = (run: Run) => current === run && !hub.signal.aborted;

  const removeStep = async (run: Run) => {
    if (run.status === "showing") {
      run.status = "closing";
      run.view?.leave();
      await pause(hub.signal, closeDuration);
    }
    run.view?.remove();
    run.view = undefined;
    run.stepEnded.abort();
    run.step = undefined;
    run.status = "idle";
  };
  const finish = async (run: Run, reason: CloseReason) => {
    if (current !== run) {
      return;
    }
    current = undefined;
    run.ended.abort();
    forgetProgress();
    await Promise.race([
      hub.announced(run.flow.id),
      pause(hub.signal, announceLimit),
    ]);
    if (hub.signal.aborted) {
      return;
    }
    const { next_content_id: next, redirect_new_tab: newTab } = run.flow.data;
    const address = textOf(run.flow.data.redirect_url);
    const references = referencesOf(run.flow);
    if (!address && !next) {
      hub.notices.crowded.emit(false);
    }
    if (reason !== "completed") {
      return;
    }
    if (address) {
      if (next) {
        saveNext(String(next), references);
      }
      openAddress(hub.signal, address, Boolean(newTab));
    } else if (next) {
      hub.notices.show.emit({ id: String(next), references });
    }
  };
  /** Take a flow off the page without an event. */
  const close = async (reason: CloseReason) => {
    const run = current;
    if (run) {
      await removeStep(run);
      await finish(run, reason);
    }
  };
  const fail = (run: Run, error: string, details: string) => {
    run.status = "failed";
    if (run.step) {
      run.journal.failed(run.step, error, details);
    }
  };

  const waitForPage = (run: Run, step: FlowStep, status: Value) => {
    const pattern = textOf(step.parameters.url) ?? "";
    const matches = matchesAddress(pattern, location.href);
    const checked = hub.state.checked?.url ?? "";
    const { remainingPagesToCheck } = readProgress();
    const arrived =
      status === progress.shown ||
      (matchesAddress(pattern, checked) &&
        matchesAddress(checked, location.href)) ||
      (status === progress.attempted &&
        remainingPagesToCheck !== undefined &&
        remainingPagesToCheck !== 2 &&
        matches);
    if (arrived) {
      run.journal.completed(step, false);
    } else {
      run.journal.attempted(step);
    }
    return arrived;
  };
  const redirect = async (run: Run, step: FlowStep) => {
    const { journal } = run;
    journal.shown(step);
    const { initiated_by_user: byVisitor, new_tab: newTab } = step.parameters;
    const address = textOf(step.parameters.url) ?? "";
    if (byVisitor) {
      return false;
    }
    if (matchesAddress(address, location.href)) {
      journal.completed(step, false);
      return true;
    }
    await Promise.race([hub.notices.sent.next(), pause(hub.signal, 1500)]);
    await Promise.race([
      hub.announced(run.flow.id),
      pause(hub.signal, announceLimit),
    ]);
    openAddress(run.ended.signal, address, Boolean(newTab));
    return false;
  };
  /** Continue a redirect on the page that it opened. */
  const arrive = (run: Run, step: FlowStep, status: Value) => {
    if (status === progress.attempted) {
      run.journal.attempted(step);
    }
    if (status !== progress.shown) {
      run.journal.shown(step);
    }
    if (status !== progress.completed) {
      run.journal.completed(step, false);
    }
    return true;
  };

  const ready = (run: Run, step: FlowStep) => {
    const { signal } = run.stepEnded;
    nextFrame(signal, () => {
      run.status = "ready";
      run.journal.shown(step);
      run.view?.begin?.();
      run.journal.styled(step);
      later(signal, revealDelay, () => {
        run.status = "showing";
        run.view?.reveal();
        timing.mark(run.requestId, "shown");
        run.journal.revealed(step);
      });
    });
  };
  const createHost = (
    run: Run,
    step: FlowStep,
    end: (endFlow?: boolean) => Promise<void>
  ): StepHost => {
    const { flow, journal } = run;
    const completed = (endFlow = false) => journal.completed(step, endFlow);
    const references = referencesOf(flow);
    return {
      activate(child) {
        run.activatedAt = Date.now();
        journal.childActivated(step, child);
      },
      complete(endFlow) {
        completed(endFlow);
        void end(endFlow);
      },
      completed,
      deactivate(child) {
        journal.childDeactivated(step, child, Date.now() - run.activatedAt);
      },
      end: (endFlow) => {
        void end(endFlow);
      },
      interact(child, destination, details = {}, category = "internal") {
        journal.interacted(step, child, "click", {
          category,
          destination,
          ...details,
        });
      },
      journal,
      nextContent: (id) => saveNext(id, references),
      ready: () => ready(run, step),
      show: (id) => hub.notices.show.emit({ id, references }),
      skip(child) {
        journal.skipped(step, child);
        void close("skipped");
      },
    };
  };
  const present = async (
    run: Run,
    step: FlowStep,
    end: (endFlow?: boolean) => Promise<void>
  ) => {
    const factory = views.get(step.type);
    if (!factory) {
      fail(run, "Unknown step type.", JSON.stringify({ type: step.type }));
      return;
    }
    if (!isHotspots(step)) {
      hub.notices.crowded.emit(true);
    }
    const { signal } = run.stepEnded;
    const theme = await themes.load(step.attributes.style);
    if (!signal.aborted && isActive(run)) {
      const host = createHost(run, step, end);
      const { flow } = run;
      const view = factory({ flow, host, hub, signal, step, theme });
      // A listener can withdraw consent while the view draws itself.
      if (hub.signal.aborted) {
        view.remove();
      } else {
        run.view = view;
      }
    }
  };

  const begin = async (run: Run, step: FlowStep, status?: Value) => {
    run.step = step;
    run.address = location.href;
    run.stepEnded = new AbortController();
    const end = async (endFlow = false) => {
      if (!isActive(run) || run.step !== step) {
        return;
      }
      const next = endFlow ? undefined : run.flow.steps[step.index + 1];
      await removeStep(run);
      if (!isActive(run)) {
        return;
      }
      if (!next) {
        await finish(run, "completed");
        return;
      }
      if (isHotspots(next)) {
        hub.notices.crowded.emit(false);
      }
      run.journal.attempted(next);
      await begin(run, next);
    };
    if (!isAction(step)) {
      await (status ? end() : present(run, step, end));
      return;
    }
    let done = false;
    if (isWaiting(step)) {
      const known = status || readProgress().status || progress.attempted;
      done = waitForPage(run, step, known);
    } else {
      done = status ? arrive(run, step, status) : await redirect(run, step);
    }
    if (done) {
      await end();
    }
  };

  const createRun = (flow: Flow, { address, requestId }: StartOptions): Run => {
    const events = flowEvents(flow, hub.sessionId());
    return {
      activatedAt: 0,
      address: address ?? location.href,
      ended: new AbortController(),
      flow,
      journal: createJournal(hub, timing, { events, flow, requestId }),
      requestId,
      status: "idle",
      stepEnded: new AbortController(),
    };
  };
  const launch = (run: Run, step: FlowStep, status?: Value) => {
    cancelAttempts();
    drop();
    current = run;
    void begin(run, step, status);
  };
  const clear = () => {
    drop();
    cancelAttempts();
  };
  hub.signal.addEventListener("abort", clear, { once: true });

  return {
    /** Start a flow, or keep trying until its first target is on the page. */
    attempt(flow: Flow, options: StartOptions = {}) {
      const [first] = flow.steps;
      if (!first) {
        return false;
      }
      const run = createRun(flow, options);
      if (!isWaiting(first)) {
        run.journal.attempted(first);
      }
      const enter = () => {
        experiments.enter("flow", flow.id);
        launch(run, first);
      };
      const { canStart, errors } = missingTargets(first);
      if (canStart && !hub.signal.aborted) {
        enter();
        return true;
      }
      run.journal.childErrors(first, errors);
      // A listener of these events can withdraw consent.
      if (hub.signal.aborted) {
        return false;
      }
      const { signal } = attempts;
      every(signal, retryInterval, () => {
        if (missingTargets(first).canStart) {
          enter();
        }
      });
      return false;
    },
    cancelAttempts,
    /** Forget the flow and the ones that still wait for their target. */
    clear,
    close,
    current: () => current,
    /** Continue a flow that an earlier page started. */
    resume: (flow: Flow, step: FlowStep, status?: Value) =>
      launch(createRun(flow, {}), step, status),
  };
};
export type Runs = ReturnType<typeof createRuns>;
