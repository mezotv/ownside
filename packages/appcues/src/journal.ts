import { fieldsOf, isPresent, isText, parseFields } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { parameter } from "./addresses.js";
import type { PageEvent } from "./events.js";
import type { Flow, FlowChild, FlowEvents, FlowStep } from "./flow.js";
import { isRedirect, isSurvey, isWaiting, referencesOf } from "./flow.js";
import type { Hub } from "./hub.js";
import {
  readSaved,
  readTabFields,
  saved,
  tab,
  writeSaved,
  writeTab,
  writeTabFields,
} from "./keys.js";
import type { Timing } from "./timing.js";

/** Where a flow stands, kept for the pages that follow. */
export const progress = {
  attempted: "STEP_ATTEMPTED",
  completed: "STEP_COMPLETED",
  shown: "STEP_SHOWN",
} as const;
export const readProgress = (): Fields => readTabFields(tab.flow) ?? {};
export const saveProgress = (values: Fields) =>
  writeTabFields(tab.flow, { ...readProgress(), ...values });
export const forgetProgress = () => writeTab(tab.flow, null);

const errorLifetime = 30 * 24 * 60 * 60 * 1000;
/** Missing targets, so that each is reported once and its return can be too. */
const readErrors = () => {
  const stored = parseFields(readSaved(saved.targetErrors)) ?? {};
  return Object.fromEntries(
    Object.entries(stored).filter(([, entry]) => {
      const { expiresAt, ts } = fieldsOf(entry);
      return Number(expiresAt ?? Number(ts) + errorLifetime) > Date.now();
    })
  );
};

const isFirst = (step: FlowStep) => step.index === 0;

export interface JournalEntry {
  events: FlowEvents;
  flow: Flow;
  requestId: string | undefined;
}
/** Report what happens in one flow, and remember its progress. */
export const createJournal = (
  hub: Hub,
  timing: Timing,
  { events, flow, requestId }: JournalEntry
) => {
  const report = (list: PageEvent[]) => {
    hub.report(flow.id, ...list);
  };
  const save = (step: FlowStep, status: string) =>
    saveProgress({
      flowId: flow.id,
      stepId: step.id,
      ...referencesOf(flow),
      status,
    });
  const waitingBegan = (step: FlowStep) => {
    report([
      ...(isFirst(step) ? [events.flow("flow_started")] : []),
      events.step("step_started", step),
    ]);
    const { remainingPagesToCheck } = readProgress();
    const { page_check_limit: limit } = step.parameters;
    saveProgress({
      ...referencesOf(flow),
      remainingPagesToCheck:
        [remainingPagesToCheck, limit].find(Number.isFinite) ?? 2,
    });
  };
  return {
    attempted(step: FlowStep) {
      if (isSurvey(step)) {
        return;
      }
      if (isWaiting(step)) {
        waitingBegan(step);
      }
      report([
        ...(isFirst(step) ? [events.flow("flow_attempted")] : []),
        events.step("step_attempted", step),
      ]);
      save(step, progress.attempted);
    },
    childActivated(step: FlowStep, child: string) {
      if (!isSurvey(step)) {
        report([events.child("step_child_activated", step, child)]);
      }
    },
    childDeactivated(step: FlowStep, child: string, timeSpent: number) {
      if (!isSurvey(step)) {
        report([
          events.child("step_child_deactivated", step, child, { timeSpent }),
        ]);
      }
    },
    /** Report missing targets once per browser and month. */
    childErrors(step: FlowStep, errors: Map<string, string>) {
      const known = readErrors();
      const added = [...errors].filter(([id]) => !isPresent(known[id]));
      if (added.length === 0) {
        return;
      }
      report(
        added.map(([id, error]) =>
          events.child("step_child_error", step, id, { error })
        )
      );
      const entries = added.map(([id, error]): [string, Value] => [
        id,
        { error, errorReported: true, expiresAt: Date.now() + errorLifetime },
      ]);
      writeSaved(
        saved.targetErrors,
        JSON.stringify({ ...known, ...Object.fromEntries(entries) })
      );
    },
    childrenFound(step: FlowStep, children: FlowChild[]) {
      const known = readErrors();
      const back = children.filter(({ id }) => isPresent(known[id]));
      if (back.length === 0) {
        return;
      }
      report(
        back.map(({ id }) => events.child("step_child_recovered", step, id))
      );
      const gone = new Set(back.map(({ id }) => id));
      const left = Object.entries(known).filter(([id]) => !gone.has(id));
      writeSaved(saved.targetErrors, JSON.stringify(Object.fromEntries(left)));
    },
    completed(step: FlowStep, endFlow: boolean) {
      const last = endFlow || step.index === flow.steps.length - 1;
      report([
        events.step("step_completed", step),
        ...(last ? [events.flow("flow_completed")] : []),
      ]);
      if (isWaiting(step)) {
        const {
          navByADTT: _byClick,
          remainingPagesToCheck: _left,
          ...rest
        } = readProgress();
        writeTabFields(tab.flow, rest);
      }
      save(step, progress.completed);
    },
    event: events.child,
    failed(step: FlowStep, error: string, details: string) {
      report([
        events.step("step_error", step, { details, error }),
        ...(isFirst(step)
          ? [events.flow("flow_error", { details, error })]
          : []),
        events.step("step_aborted", step),
        events.flow("flow_aborted"),
      ]);
    },
    interacted(
      step: FlowStep,
      child: string | undefined,
      interactionType: string,
      interaction: Fields
    ) {
      report([
        events.child("step_interacted", step, child, {
          interaction,
          interactionType,
        }),
      ]);
    },
    report,
    revealed(step: FlowStep) {
      const metrics = isFirst(step)
        ? timing.report(requestId, step.type)
        : undefined;
      const first = metrics ? { _sdkMetrics: metrics } : {};
      if (metrics) {
        hub.notices.revealed.emit({ metrics });
      }
      if (!isSurvey(step)) {
        report([
          ...(isFirst(step) ? [events.flow("flow_started", first)] : []),
          events.step("step_started", step),
        ]);
      } else if (isFirst(step)) {
        report([
          events.flow("nps_survey_started", first, "NPS Survey Started"),
        ]);
      }
    },
    shown(step: FlowStep) {
      if (!isSurvey(step)) {
        const current = readProgress();
        const isNew = isFirst(step) || Object.keys(current).length === 0;
        saveProgress({
          ...referencesOf(flow),
          fromPermalink: Boolean(
            isNew ? parameter("appcue") : current.fromPermalink
          ),
          status: progress.shown,
          submissionId: isNew ? crypto.randomUUID() : current.submissionId,
        });
      }
      if (isFirst(step) && !isRedirect(step) && !isWaiting(step)) {
        timing.mark(requestId, "render");
      }
    },
    skipped(step: FlowStep, child: string | undefined) {
      report([
        events.child("step_skipped", step, child),
        events.flow("flow_skipped", {
          stepId: step.id,
          stepNumber: step.index,
        }),
      ]);
    },
    styled(step: FlowStep) {
      if (isFirst(step)) {
        timing.mark(requestId, "styled");
      }
    },
    submissionId: () => {
      const { submissionId } = readProgress();
      return isText(submissionId) ? submissionId : undefined;
    },
  };
};
export type Journal = ReturnType<typeof createJournal>;
