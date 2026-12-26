import type { Fields } from "@ownside/core/values";

const most = 10_000;
const sampleRate = 0.1;

const counter = () => {
  const counts: Record<string, number> = {};
  const state = { counts, saturated: false };
  return {
    add(name: string, amount = 1) {
      const next = (counts[name] ?? 0) + amount;
      state.saturated ||= next > most;
      counts[name] = Math.min(next, most);
    },
    get isEmpty() {
      return Object.keys(counts).length === 0;
    },
    state,
  };
};
export type PictureOutcome =
  | "cancelled"
  | "captured"
  | "capture_unavailable"
  | "catalog_missing"
  | "draw_failed"
  | "failure_report_cancelled"
  | "failure_report_catalog_missing"
  | "failure_report_failed"
  | "failure_report_rate_limited"
  | "failure_report_unavailable"
  | "failure_report_unreachable"
  | "failure_reported"
  | "no_size"
  | "oversized"
  | "throttled"
  | "translated"
  | "unmaskable"
  | "unsupported"
  | "upload_failed"
  | "uploaded";
export interface PictureNote {
  attempts?: number;
  drawFailure?: string;
  eligibleControls?: number;
  frameContext?: string;
  imageBytes?: number;
  maskedControls?: number;
  refusal?: string;
}

const pictureNotes = () => {
  const outcomes = counter();
  const failures = counter();
  const refusals = counter();
  const totals = counter();
  let maxImageBytes = 0;
  return {
    add(outcome: PictureOutcome, note: PictureNote = {}) {
      outcomes.add(outcome);
      if (note.drawFailure) {
        failures.add(note.drawFailure);
      }
      if (note.refusal) {
        refusals.add(note.refusal);
      }
      totals.add("attempts", note.attempts ?? 0);
      totals.add("eligibleControls", note.eligibleControls ?? 0);
      totals.add("maskedControls", note.maskedControls ?? 0);
      totals.add(
        "sameOriginFrames",
        Number(note.frameContext === "same_origin")
      );
      maxImageBytes = Math.max(maxImageBytes, note.imageBytes ?? 0);
    },
    report: (): Fields | undefined =>
      outcomes.isEmpty
        ? undefined
        : {
            ...totals.state.counts,
            counts: outcomes.state.counts,
            drawFailures: failures.isEmpty ? undefined : failures.state.counts,
            maxImageBytes,
            refusals: refusals.isEmpty ? undefined : refusals.state.counts,
            saturated: [outcomes, failures, refusals, totals].some(
              ({ state }) => state.saturated
            ),
          },
  };
};

const createNotes = () => ({
  decisions: new Map<string, ReturnType<typeof counter>>(),
  enterSkips: counter(),
  matches: { fork: 0, prior: 0, visitor: 0 },
  parsing: counter(),
  pictures: pictureNotes(),
});

/** Count what happened to forms. The numbers go along with later requests. */
export const createDiagnostics = () => {
  let notes = createNotes();
  let policies = counter();
  let isSampled: boolean | undefined;
  const isChosen = () => {
    isSampled ??= Math.random() < sampleRate;
    return isSampled;
  };
  const takePolicies = () => {
    const taken = policies;
    policies = counter();
    return taken.isEmpty ? undefined : { capturePolicy: taken.state };
  };
  return {
    /** Why a form was sent to the catalog or not. */
    decided(reason: string, isNormalized: boolean) {
      if (isChosen()) {
        const cohort = isNormalized ? "normalized" : "canonical";
        const counts = notes.decisions.get(cohort) ?? counter();
        notes.decisions.set(cohort, counts);
        counts.add(reason);
      }
    },
    enterSkipped(isScheduler: boolean) {
      if (isChosen()) {
        notes.enterSkips.add("schedulerMatched", Number(isScheduler));
        notes.enterSkips.add("schedulerUnmatched", Number(!isScheduler));
      }
    },
    matched(kind: "fork" | "prior" | "visitor") {
      notes.matches[kind] = 1;
    },
    picture(outcome: PictureOutcome, note?: PictureNote) {
      notes.pictures.add(outcome, note);
    },
    policy(outcome: string) {
      policies.add(outcome);
    },
    rejected(invalidForms: number) {
      notes.parsing.add("rejectedCatalogs");
      notes.parsing.add("invalidLinkedForms", invalidForms);
    },
    /** Take all numbers since the last report, or nothing if there are none. */
    take(): Fields | undefined {
      const { decisions, enterSkips, matches, parsing, pictures } = notes;
      notes = createNotes();
      const cohorts = Object.fromEntries(
        [...decisions].map(([name, { state }]) => [name, state])
      );
      const report: Fields = { ...takePolicies() };
      if (decisions.size > 0) {
        report.decisions = { cohorts, sampleRate };
      }
      if (!parsing.isEmpty) {
        const { counts, saturated } = parsing.state;
        report.parsing = { ...counts, saturated };
      }
      if (!enterSkips.isEmpty) {
        const { counts, saturated } = enterSkips.state;
        report.enterSkips = {
          disabledDefaultSubmitter: { ...counts, saturated },
          sampleRate,
        };
      }
      const drawn = pictures.report();
      if (drawn) {
        report.pictures = drawn;
      }
      if (Object.values(matches).some(Boolean)) {
        report.shapeMatches = matches;
      }
      return Object.keys(report).length > 0 ? report : undefined;
    },
    takePolicies,
  };
};
export type Diagnostics = ReturnType<typeof createDiagnostics>;
