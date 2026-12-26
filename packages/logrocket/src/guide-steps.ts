import { later } from "@ownside/core/client";
import { randomId } from "@ownside/core/crypto";

import { isShown, needsEarlier } from "./guide-conditions.js";
import { matchesDevice } from "./guide-model.js";
import type { Cadence, Guide, GuideStep } from "./guide-model.js";
import type {
  GuideChange,
  GuideState,
  GuideStates,
  GuideStatus,
  GuideStorage,
} from "./guide-state.js";
import type { GuideTriggers } from "./guide-triggers.js";
import type { Answer, GuideView } from "./guide-view.js";
import { guarded } from "./items.js";
import type { Sink } from "./sink.js";

const day = 86_400_000;
const delayUnits = new Map([
  ["days", day],
  ["hours", 3_600_000],
  ["minutes", 60_000],
  ["seconds", 1000],
]);
const stamps = {
  completedAt: "completed_at",
  dismissedAt: "dismissed_at",
  firstSeenAt: "first_seen_at",
  lastShownAt: "shown_at",
} as const;
type Stamp = keyof typeof stamps;
/** Fields that describe the question at which a guide was left. */
const noAction = {
  currentActionID: undefined,
  currentActionPosition: undefined,
  hasAnswers: undefined,
  submissionID: undefined,
} satisfies GuideChange;

interface Resume {
  hasAnswers: boolean;
  index: number;
  position: number;
  submissionID: string;
}
interface Position {
  isResuming?: boolean;
  phase: "done" | "running" | "waiting";
  resume?: Resume | undefined;
  satisfied: Map<string, boolean>;
  stepID: string;
}
type Schedule = Cadence & { since: number | undefined };

/** Add calendar months, and stay within a shorter month. */
const addMonths = (time: number, months: number) => {
  const date = new Date(time);
  const wanted = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const last = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)
  ).getUTCDate();
  date.setUTCDate(Math.min(wanted, last));
  return date.getTime();
};
const dueTime = ({ since, unit, value }: Schedule) => {
  if (since === undefined || value === 0) {
    return;
  }
  if (unit === "months") {
    return addMonths(since, value);
  }
  const lengths = new Map([
    ["days", day],
    ["weeks", 7 * day],
  ]);
  const length = lengths.get(unit);
  return length === undefined ? undefined : since + value * length;
};
const isDue = (schedule: Schedule) => {
  const due = dueTime(schedule);
  return due !== undefined && Date.now() >= due;
};
const triggerKey = ({ uuid }: GuideStep, index: number) => `${uuid}-${index}`;
const running = (stepID: string) => `in progress:${stepID}`;

/** Read the text that older versions store for the progress of a guide. */
const readPosition = (
  { steps }: Guide,
  stored: string
): Position | undefined => {
  const [first] = steps;
  const last = steps.at(-1);
  if (!first || !last) {
    return;
  }
  if (stored === "done") {
    return { phase: "done", satisfied: new Map(), stepID: last.uuid };
  }
  if (stored.includes("in progress")) {
    const stepID = stored.split(":")[1] || first.uuid;
    return { phase: "running", satisfied: new Map(), stepID };
  }
  const step = steps.find(({ uuid }) => uuid === stored) ?? first;
  return {
    phase: step.triggers.length > 0 ? "waiting" : "done",
    satisfied: new Map(
      step.triggers.map((_trigger, index) => [triggerKey(step, index), false])
    ),
    stepID: step.uuid,
  };
};

const cancel = (timers: Map<string, () => void>, guideID: string) => {
  timers.get(guideID)?.();
  timers.delete(guideID);
};
const statusOf = (stored: string): GuideStatus => {
  if (stored === "done") {
    return "completed";
  }
  return stored.includes("in progress") ? "in_progress" : "not_started";
};
const scheduleOf = (
  [first]: GuideStep[],
  { completedAt, dismissedAt, lastShownAt, status }: GuideState
): Schedule | undefined => {
  if (!first) {
    return;
  }
  const { completed, dismissed, in_progress: inProgress } = first.retriggers;
  switch (status) {
    case "completed": {
      const isUndated = completedAt === undefined && dismissedAt === undefined;
      return isUndated && !completed.isEnabled && dismissed.isEnabled
        ? { ...dismissed, since: 0 }
        : { ...completed, since: completedAt ?? 0 };
    }
    case "dismissed": {
      return { ...dismissed, since: dismissedAt ?? 0 };
    }
    case "in_progress": {
      return { ...inProgress, since: lastShownAt };
    }
    default: {
      return undefined;
    }
  }
};
/** A guide can only start again when something can trigger its first step. */
const canRestart = (guide: Guide, schedule: Schedule | undefined) =>
  Boolean(schedule?.isEnabled) &&
  (guide.steps[0]?.triggers.length ?? 0) > 0 &&
  schedule !== undefined &&
  isDue(schedule);
/** Find the question at which a step was left. It can be gone since then. */
const readResume = (
  { actions }: GuideStep,
  {
    currentActionID,
    currentActionPosition,
    hasAnswers,
    submissionID,
  }: GuideState
): Resume | "gone" | undefined => {
  if (currentActionID === undefined) {
    return;
  }
  const index = actions.findIndex(({ uuid }) => uuid === currentActionID);
  if (index === -1) {
    return "gone";
  }
  const canResume =
    submissionID !== undefined &&
    currentActionPosition !== undefined &&
    currentActionPosition <= index + 1 &&
    !actions
      .slice(index)
      .some(({ condition }) => needsEarlier(condition, index));
  return canResume
    ? {
        hasAnswers: hasAnswers === true,
        index,
        position: currentActionPosition,
        submissionID,
      }
    : undefined;
};

interface StepsOptions {
  /** Whether positions come from the newer state, which the server knows too. */
  isCurrent: () => boolean;
  /** Whether changes of the progress are recorded in the newer state. */
  isTracked: () => boolean;
  /** The guide that the address asks to preview. */
  previewID: string | undefined;
  signal: AbortSignal;
  sink: Sink;
  states: GuideStates;
  storage: GuideStorage;
  triggers: GuideTriggers;
  view: GuideView;
}
/** Start the steps of guides when their triggers ask for it, and follow the answers. */
export const createGuideSteps = ({
  isCurrent,
  isTracked,
  previewID,
  signal,
  sink,
  states,
  storage,
  triggers,
  view,
}: StepsOptions) => {
  let guides: Guide[] = [];
  let positions = new Map<string, Position>();
  let activeStep: string | undefined;
  let persistent: string | undefined;
  /** Steps that began before the guides were paused must not go on. */
  let generation = 0;
  const hooks = new Map<string, Map<string, () => void>>();
  const delays = new Map<string, () => void>();
  const retriggers = new Map<string, () => void>();

  const removeHooks = (guideID: string) => {
    for (const remove of hooks.get(guideID)?.values() ?? []) {
      remove();
    }
    hooks.delete(guideID);
  };
  const closeStep = () => {
    view.remove();
    activeStep = undefined;
  };
  const failWith =
    (startedIn: number) =>
    ({ message }: Error) => {
      if (startedIn === generation) {
        closeStep();
      }
      sink.log("error", `LogRocket guide encountered error: ${message}`);
    };

  const readStamp = ({ uuid }: Guide, stamp: Stamp) => {
    if (isCurrent()) {
      return states.get(uuid)?.[stamp];
    }
    const text = storage.read(`guide_${uuid}_${stamps[stamp]}`);
    const time = Number(text);
    return text && Number.isFinite(time) ? time : undefined;
  };
  const writeStamp = ({ uuid }: Guide, stamp: Stamp) => {
    const now = Date.now();
    storage.write(`guide_${uuid}_${stamps[stamp]}`, String(now));
    if (isTracked()) {
      states.update(uuid, { [stamp]: now });
    }
    return now;
  };
  const setPosition = (guide: Guide, stored: string) => {
    const position = readPosition(guide, stored);
    if (position) {
      positions.set(guide.uuid, position);
    }
  };
  const move = (guide: Guide, stored: string, status = statusOf(stored)) => {
    setPosition(guide, stored);
    storage.write(`guide_${guide.uuid}`, stored);
    if (isTracked()) {
      const stepID = stored.includes("in progress")
        ? stored.split(":")[1]
        : stored;
      states.update(guide.uuid, {
        ...noAction,
        currentStepID: stored === "done" ? undefined : stepID || undefined,
        status,
      });
    }
  };

  const legacySchedule = (
    guide: Guide,
    stored: string
  ): Schedule | undefined => {
    const [first] = guide.steps;
    if (!first) {
      return;
    }
    const { completed, dismissed, in_progress: inProgress } = first.retriggers;
    if (stored !== "done") {
      return stored.includes("in progress")
        ? { ...inProgress, since: readStamp(guide, "lastShownAt") ?? 0 }
        : undefined;
    }
    const completedAt = readStamp(guide, "completedAt");
    const dismissedAt = readStamp(guide, "dismissedAt");
    if (completedAt === undefined && dismissedAt === undefined) {
      return { ...(completed.isEnabled ? completed : dismissed), since: 0 };
    }
    return completedAt !== undefined &&
      (dismissedAt === undefined || completedAt >= dismissedAt)
      ? { ...completed, since: completedAt }
      : { ...dismissed, since: dismissedAt };
  };
  const currentSchedule = (guide: Guide, stored: string) => {
    if (!isCurrent()) {
      return legacySchedule(guide, stored);
    }
    const state = states.get(guide.uuid);
    return state && scheduleOf(guide.steps, state);
  };
  // The functions below start one another, so they live on one object.
  const flow = {
    advance(guide: Guide, step: GuideStep, status: GuideStatus) {
      const following = guide.steps[guide.steps.indexOf(step) + 1];
      if (following) {
        move(guide, following.uuid, "in_progress");
      } else {
        move(guide, "done", status);
      }
      flow.register(guide, false);
    },
    /** Ask the questions of a step one after another. */
    ask(
      guide: Guide,
      step: GuideStep,
      submissionID: string,
      resume: Resume | undefined
    ) {
      const { actions } = step;
      const isPreview = guide.uuid === previewID;
      const startedIn = generation;
      const answers = new Map<number, Answer>();
      const path: number[] = [];
      const firstPosition = resume?.position ?? 1;
      let hasAnswers = resume?.hasAnswers ?? false;
      let isFinished = false;

      const finish = (index: number, isCancelled: boolean, isLast: boolean) => {
        if (isFinished || startedIn !== generation) {
          return;
        }
        isFinished = true;
        const isRequiredEnd =
          index === actions.length - 1 &&
          Boolean(actions[index]?.feedback?.isStrictlyRequired);
        const isComplete =
          index !== -1 && hasAnswers && (isRequiredEnd ? !isCancelled : isLast);
        if (!isPreview) {
          sink.add("guide.GuideStepEnd", () => ({
            guideID: guide.uuid,
            guideName: guide.name,
            isComplete,
            stepID: step.uuid,
            submissionID,
          }));
          writeStamp(guide, isComplete ? "completedAt" : "dismissedAt");
        }
        closeStep();
        if (!isPreview) {
          flow.advance(guide, step, isComplete ? "completed" : "dismissed");
        }
      };
      const findNext = (from: number) => {
        const given = new Map(
          [...answers].filter(([index]) => path.includes(index))
        );
        return actions.findIndex(
          ({ condition }, index) => index >= from && isShown(condition, given)
        );
      };
      const goTo = (index: number) => {
        const action = actions[index];
        if (!action) {
          return;
        }
        path.push(index);
        const current = firstPosition + path.length - 1;
        if (!isPreview && isTracked()) {
          states.update(guide.uuid, {
            currentActionID: action.uuid,
            currentActionPosition: current,
            currentStepID: step.uuid,
            hasAnswers,
            status: "in_progress",
            submissionID,
          });
        }
        if (!action.feedback) {
          sink.log(
            "warn",
            `LogRocket: this guide has a step of an unknown kind: ${String(step.name)}`
          );
          return;
        }
        view.showQuestion({
          actionID: action.uuid,
          feedback: action.feedback,
          guide,
          initial: answers.get(index),
          isSilent: isPreview,
          onAnswer(answer) {
            answers.set(index, answer);
            hasAnswers = true;
            const next = findNext(index + 1);
            if (next === -1) {
              finish(index, false, true);
            } else {
              goTo(next);
            }
          },
          onBack:
            path.length > 1
              ? () => {
                  path.pop();
                  const before = path.pop();
                  if (before !== undefined) {
                    goTo(before);
                  }
                }
              : undefined,
          onCancel: () => finish(index, true, findNext(index + 1) === -1),
          onError: failWith(startedIn),
          progress: {
            current,
            style: guide.progressStyle,
            total: actions.length,
          },
          step,
          submissionID,
        });
      };
      const first = findNext(resume?.index ?? 0);
      if (first === -1) {
        finish(-1, false, true);
      } else {
        goTo(first);
      }
    },
    /** Show the button that opens a guide whenever the visitor wants. */
    offer(guide: Guide, step: GuideStep) {
      if (persistent !== undefined) {
        return;
      }
      persistent = guide.uuid;
      const startedIn = generation;
      view.showToggle(
        guide,
        () => {
          if (startedIn === generation) {
            persistent = undefined;
            view.remove();
            flow.run(guide, step);
          }
        },
        failWith(startedIn)
      );
    },
    /** Wait for the triggers of the current step, or for the time to start again. */
    register(guide: Guide, testsCurrentPage: boolean) {
      const { steps, uuid } = guide;
      removeHooks(uuid);
      cancel(retriggers, uuid);
      const position = positions.get(uuid);
      if (!position) {
        return;
      }
      const step = steps.find((entry) => entry.uuid === position.stepID);
      if (!step) {
        sink.log(
          "warn",
          `LogRocket: guide ${uuid} has no step ${position.stepID}`
        );
        return;
      }
      if (position.isResuming) {
        flow.scheduleRestart(guide, running(position.stepID));
      }
      if (uuid === previewID) {
        const [first] = steps;
        if (first?.isPersistent) {
          flow.offer(guide, first);
        } else if (first) {
          flow.run(guide, first);
        }
        return;
      }
      if (position.phase === "waiting") {
        flow.wait(guide, step, testsCurrentPage);
        return;
      }
      flow.scheduleRestart(
        guide,
        position.phase === "running" ? running(position.stepID) : "done"
      );
      const isOffered =
        step.isPersistent &&
        step.isRepeatable &&
        step.triggers.every(({ device }) => !device || matchesDevice(device));
      if (isOffered) {
        flow.offer(guide, step);
      }
    },
    run(guide: Guide, step: GuideStep) {
      if (activeStep !== undefined) {
        return;
      }
      const { uuid } = guide;
      cancel(delays, uuid);
      const resume = positions.get(uuid)?.resume;
      const submissionID = resume?.submissionID ?? randomId();
      activeStep = step.uuid;
      if (uuid !== previewID) {
        sink.add("guide.GuideStepStart", () => ({
          guideID: uuid,
          guideName: guide.name,
          stepID: step.uuid,
          submissionID,
        }));
        writeStamp(guide, "lastShownAt");
        move(guide, running(step.uuid));
      }
      flow.ask(guide, step, submissionID, resume);
    },
    /** Some guides wait for a time after the visitor has first met their triggers. */
    runDelayed(guide: Guide, step: GuideStep) {
      const { delay } = step;
      if (persistent !== undefined) {
        return;
      }
      const length = delayUnits.get(delay.unit);
      const isDelayed =
        delay.isEnabled &&
        readStamp(guide, "lastShownAt") === undefined &&
        length !== undefined &&
        Number.isInteger(delay.value) &&
        delay.value > 0;
      if (!isDelayed) {
        flow.run(guide, step);
        return;
      }
      const seenAt =
        readStamp(guide, "firstSeenAt") ?? writeStamp(guide, "firstSeenAt");
      const rest = seenAt + delay.value * length - Date.now();
      if (rest <= 0) {
        flow.run(guide, step);
        return;
      }
      if (delays.has(guide.uuid) || rest > day) {
        return;
      }
      const resumeStep = () => {
        delays.delete(guide.uuid);
        const position = positions.get(guide.uuid);
        const isReady =
          position?.stepID === step.uuid &&
          position.phase === "waiting" &&
          [...position.satisfied.values()].every(Boolean);
        if (isReady) {
          flow.runDelayed(guide, step);
        }
      };
      delays.set(guide.uuid, later(signal, rest, resumeStep));
    },
    satisfy(guide: Guide, step: GuideStep, key: string) {
      const { uuid } = guide;
      const position = positions.get(uuid);
      if (position?.phase !== "waiting") {
        sink.log(
          "warn",
          `LogRocket: guide ${uuid} was not waiting at step ${step.uuid}`
        );
        return;
      }
      position.satisfied.set(key, true);
      hooks.get(uuid)?.get(key)?.();
      hooks.get(uuid)?.delete(key);
      if (
        [...position.satisfied.values()].every(Boolean) &&
        persistent === undefined
      ) {
        flow.runDelayed(guide, step);
      }
    },
    /** Return a finished guide to its first step once it may be shown again. */
    scheduleRestart(guide: Guide, stored: string) {
      const schedule = currentSchedule(guide, stored);
      const due = schedule?.isEnabled ? dueTime(schedule) : undefined;
      const [first] = guide.steps;
      if (due === undefined || !first) {
        return;
      }
      const restart = (from: string) => {
        if (canRestart(guide, currentSchedule(guide, from))) {
          move(guide, first.uuid);
          flow.register(guide, true);
        }
      };
      const rest = due - Date.now();
      if (rest <= 0) {
        restart(stored);
        return;
      }
      if (rest > day) {
        return;
      }
      const check = () => {
        retriggers.delete(guide.uuid);
        const position = positions.get(guide.uuid);
        if (!position) {
          return;
        }
        if (position.phase === "running" || position.isResuming) {
          restart(running(position.stepID));
        } else if (position.phase === "done") {
          restart("done");
        }
      };
      retriggers.set(guide.uuid, later(signal, rest, check));
    },
    wait(guide: Guide, step: GuideStep, testsCurrentPage: boolean) {
      const waiting = [];
      for (const [index, trigger] of step.triggers.entries()) {
        const key = triggerKey(step, index);
        if (!trigger.device) {
          waiting.push({ key, trigger });
        } else if (matchesDevice(trigger.device)) {
          flow.satisfy(guide, step, key);
        } else {
          return;
        }
      }
      const added = new Map<string, () => void>();
      hooks.set(guide.uuid, added);
      for (const { key, trigger } of waiting) {
        added.set(
          key,
          triggers.add(
            key,
            trigger,
            () => flow.satisfy(guide, step, key),
            testsCurrentPage
          )
        );
      }
    },
  };

  /** Find where a guide goes on, from the state that the server shares. */
  const loadCurrent = (guide: Guide) => {
    const { steps, uuid } = guide;
    const [first] = steps;
    const state = states.get(uuid);
    if (!first || state?.status === "ended") {
      return;
    }
    if (!state) {
      setPosition(guide, first.uuid);
      return;
    }
    const { currentStepID, status } = state;
    if (status === "completed" || status === "dismissed") {
      setPosition(guide, "done");
      return;
    }
    const isRunning = status === "in_progress";
    if (isRunning && currentStepID === undefined) {
      states.update(uuid, { ...noAction, status: "ended" });
      return;
    }
    const end = () =>
      states.update(uuid, {
        ...noAction,
        currentStepID: undefined,
        status: "ended",
      });
    const step = steps.find(
      (entry) => entry.uuid === (currentStepID ?? first.uuid)
    );
    if (!step) {
      end();
      return;
    }
    if (!isRunning) {
      setPosition(guide, step.uuid);
      return;
    }
    if (canRestart(guide, scheduleOf(steps, state))) {
      states.update(uuid, {
        ...noAction,
        currentStepID: first.uuid,
        status: "not_started",
      });
      setPosition(guide, first.uuid);
      return;
    }
    if (step.isPersistent && step.isRepeatable) {
      setPosition(guide, running(step.uuid));
      return;
    }
    const resume = readResume(step, state);
    if (resume === "gone") {
      end();
      return;
    }
    const position = readPosition(guide, step.uuid);
    if (position) {
      positions.set(uuid, {
        ...position,
        isResuming: true,
        phase: "waiting",
        resume,
      });
    }
  };
  const pause = () => {
    for (const { uuid } of guides) {
      removeHooks(uuid);
      cancel(delays, uuid);
      cancel(retriggers, uuid);
    }
    activeStep = undefined;
    persistent = undefined;
    generation += 1;
    view.remove();
  };
  return {
    /** Go on from the stored progress, with the older or the newer format. */
    activate(testsCurrentPage: boolean) {
      pause();
      positions = new Map();
      for (const guide of guides) {
        if (isCurrent()) {
          loadCurrent(guide);
        } else if (guide.steps[0]) {
          setPosition(
            guide,
            storage.read(`guide_${guide.uuid}`) || guide.steps[0].uuid
          );
        }
      }
      for (const guide of guides) {
        guarded(() => flow.register(guide, testsCurrentPage));
      }
    },
    configure(next: Guide[]) {
      pause();
      guides = next;
    },
    pause,
  };
};
export type GuideSteps = ReturnType<typeof createGuideSteps>;
