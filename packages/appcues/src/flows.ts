import { textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { matchesAddress, withoutParameter } from "./addresses.js";
import type { Experiments } from "./experiments.js";
import type { Flow, FlowStep, References } from "./flow.js";
import { isRedirect, isWaiting, readFlow } from "./flow.js";
import {
  forgetProgress,
  progress,
  readProgress,
  saveProgress,
} from "./journal.js";
import type { Runs, StartOptions } from "./runs.js";
import type { Timing } from "./timing.js";

interface ChooseOptions extends StartOptions {
  /** An event can replace the flow that is on the page. */
  override: boolean;
}
type Fetch = (id: string) => Promise<Fields | undefined>;

const goesTo = (step: FlowStep | undefined) =>
  matchesAddress(textOf(step?.parameters.url) ?? "", location.href);
const pagesLeft = (stored: Fields, step: FlowStep) =>
  Number(
    [stored.remainingPagesToCheck, step.parameters.page_check_limit].find(
      Number.isFinite
    ) ?? 2
  );
interface Continuation {
  status: Value;
  step: FlowStep | undefined;
}
/** Which step goes on after the visitor changed the page. */
const continuation = (flow: Flow, stored: Fields): Continuation | undefined => {
  let step = flow.steps.find(({ id }) => id === stored.stepId);
  let { status } = stored;
  const expected =
    (isRedirect(step) && goesTo(step)) || stored.navByADTT || isWaiting(step);
  if (!step || !expected) {
    return;
  }
  if (!isRedirect(step) && status === progress.completed) {
    step = flow.steps[step.index + 1];
    status = progress.attempted;
  }
  if (!step || !(isRedirect(step) || isWaiting(step))) {
    return;
  }
  return status === progress.completed
    ? { status: null, step: flow.steps[step.index + 1] }
    : { status, step };
};

/** Chooses which flow runs, and continues one after the page changed. */
export const createFlows = (
  runs: Runs,
  experiments: Experiments,
  timing: Timing
) => {
  const giveUp = async () => {
    runs.cancelAttempts();
    await runs.close("clear");
  };
  const countDown = async (step: FlowStep, stored: Fields) => {
    const run = runs.current();
    if (run && goesTo(step)) {
      runs.resume(run.flow, step);
      return true;
    }
    if (stored.remainingPagesToCheck === 1) {
      await giveUp();
      return false;
    }
    saveProgress({
      remainingPagesToCheck: Number(stored.remainingPagesToCheck) - 1,
    });
    return true;
  };
  const goOn = async (flow: Flow, stored: Fields) => {
    const { status, step } = continuation(flow, stored) ?? {};
    if (!step) {
      return false;
    }
    let kept = stored;
    if (isWaiting(step)) {
      const left = pagesLeft(stored, step);
      if (left <= 1) {
        await giveUp();
        if (!stored.fromPermalink) {
          forgetProgress();
        }
        return false;
      }
      kept = {
        ...stored,
        remainingPagesToCheck: left - 1,
        status: progress.attempted,
        stepId: step.id,
      };
    }
    saveProgress(kept);
    runs.resume(flow, step, status);
    return true;
  };

  return {
    /** Start the first of the flows that may and can start. */
    async choose(flows: Fields[], { override, ...options }: ChooseOptions) {
      const before = runs.current();
      if (before && before.status !== "failed" && !override) {
        return;
      }
      let first = true;
      let replaced = !before;
      for (const data of flows) {
        const flow = readFlow(data);
        if (before?.flow.id === flow.id) {
          return;
        }
        const isControl = experiments.isControl("flow", flow.id);
        if (isControl) {
          experiments.enter("flow", flow.id);
        }
        if (!replaced && override) {
          replaced = true;
          // oxlint-disable-next-line no-await-in-loop -- The page has room for one flow.
          await giveUp();
        }
        if (isControl) {
          continue;
        }
        if (first) {
          timing.mark(options.requestId, "attempt");
        }
        if (runs.attempt(flow, options)) {
          return;
        }
        first = false;
      }
    },
    /** Close what belongs to another page. */
    async leavePage() {
      const run = runs.current();
      if (
        run &&
        withoutParameter(run.address) !== withoutParameter(location.href)
      ) {
        await runs.close("clear");
      }
    },
    /** Look at the stored flow. Tell whether it goes on. */
    async resume(fetch: Fetch) {
      const run = runs.current();
      let stored = readProgress();
      const step = run?.flow.steps.find(({ id }) => id === stored.stepId);
      if (isWaiting(step) && goesTo(step)) {
        saveProgress({ status: progress.shown });
        stored = readProgress();
      }
      const id = textOf(stored.flowId);
      if (!id) {
        return false;
      }
      const running = run?.flow.id === id;
      if (step && running && isWaiting(step)) {
        return await countDown(step, stored);
      }
      if (!stored.fromPermalink) {
        forgetProgress();
      }
      const data = running ? run.flow.data : await fetch(id);
      const references: References = {
        campaignId: stored.campaignId,
        tacticId: stored.tacticId,
      };
      return data ? await goOn(readFlow(data, references), stored) : false;
    },
    show(data: Fields, references?: References) {
      return runs.attempt(readFlow(data, references));
    },
  };
};
export type Flows = ReturnType<typeof createFlows>;
