import { readStorage, writeStorage } from "@ownside/core/storage";

import type { Host } from "./host.js";
import type { Answer, Answers } from "./survey-answers.js";
import type { SurveyVisitor } from "./survey-report.js";
import { roundKey } from "./survey-state.js";
import type { SurveyRound } from "./survey-state.js";
import {
  isNumber,
  isText,
  listOf,
  numberOf,
  parseJson,
  recordOf,
  textOf,
  textsOf,
} from "./values.js";
import type { Value } from "./values.js";

/** Where a visitor stopped. The stored names are PostHog's own. */
export interface Progress {
  owner?: string | undefined;
  sameVisitor?: SurveyVisitor | undefined;
  hasSentAnswer?: boolean | undefined;
  lastQuestionIndex?: number | undefined;
  questionOrder?: string[] | undefined;
  questionSnapshots?: Record<string, string> | undefined;
  responses?: Answers | undefined;
  surveyLanguage?: string | null | undefined;
  surveySubmissionId?: string | undefined;
  visitedIndices?: number[] | undefined;
}

const keyOf = (round: SurveyRound) => roundKey("inProgressSurvey_", round);
const abandonedKey = (round: SurveyRound) =>
  roundKey("abandonedSurvey_", round);

const readAnswer = (value: Value): Answer | undefined => {
  if (isText(value) || isNumber(value) || value === null) {
    return value;
  }
  return Array.isArray(value) ? textsOf(value) : undefined;
};
const readProgress = (text: string | null): Progress | undefined => {
  const saved = recordOf(parseJson(text));
  if (Object.keys(saved).length === 0) {
    return;
  }
  const responses = Object.entries(recordOf(saved.responses)).flatMap(
    ([name, value]) => {
      const answer = readAnswer(value);
      return answer === undefined ? [] : [[name, answer] as const];
    }
  );
  const snapshots = Object.entries(recordOf(saved.questionSnapshots)).flatMap(
    ([id, value]) => (isText(value) ? [[id, value] as const] : [])
  );
  return {
    hasSentAnswer:
      saved.hasSentAnswer === undefined
        ? undefined
        : saved.hasSentAnswer === true,
    lastQuestionIndex: numberOf(saved.lastQuestionIndex),
    owner: textOf(saved.owner),
    questionOrder: Array.isArray(saved.questionOrder)
      ? textsOf(saved.questionOrder)
      : undefined,
    questionSnapshots: Object.fromEntries(snapshots),
    responses: saved.responses ? Object.fromEntries(responses) : undefined,
    surveyLanguage: textOf(saved.surveyLanguage),
    surveySubmissionId: textOf(saved.surveySubmissionId),
    visitedIndices: listOf(saved.visitedIndices).filter(isNumber),
  };
};

/** Report each unfinished survey as abandoned only once. */
export const claimAbandoned = (round: SurveyRound) => {
  const key = abandonedKey(round);
  if (readStorage("localStorage", key) === "true") {
    return false;
  }
  writeStorage("localStorage", key, "true");
  return true;
};

/** Remember unfinished surveys, in memory when the browser refuses storage. */
export class ProgressStore {
  readonly #memory = new Map<string, Progress>();

  readonly #host: Host;
  readonly #visitors = new Map<
    string,
    { submissionId: string | undefined; check: SurveyVisitor }
  >();

  constructor(host: Host) {
    this.#host = host;
  }

  visitor(): SurveyVisitor {
    const { persistence } = this.#host;
    persistence.syncCookie();
    const { identityRevision } = persistence;
    const { distinctId } = this.#host;
    return (properties) => {
      persistence.syncCookie();
      return (
        persistence.identityRevision === identityRevision &&
        (!properties || properties.distinct_id === distinctId)
      );
    };
  }

  get #owner() {
    return JSON.stringify([this.#host.config.token, this.#host.distinctId]);
  }

  read(round: SurveyRound) {
    const key = keyOf(round);
    const saved =
      this.#memory.get(key) ?? readProgress(readStorage("localStorage", key));
    if (!saved?.owner) {
      return saved;
    }
    const previous = this.#visitors.get(key);
    if (previous && previous.submissionId === saved.surveySubmissionId) {
      if (!previous.check()) {
        this.clear(round);
        return;
      }
      return { ...saved, sameVisitor: previous.check };
    }
    // A reload can resume the draft only for the visitor and project that wrote it.
    const check = this.visitor();
    if (saved.owner !== this.#owner) {
      return;
    }
    this.#visitors.set(key, { check, submissionId: saved.surveySubmissionId });
    return { ...saved, sameVisitor: check };
  }
  write(round: SurveyRound, progress: Progress, sameVisitor?: SurveyVisitor) {
    const key = keyOf(round);
    if (sameVisitor) {
      if (!sameVisitor()) {
        return;
      }
      this.#visitors.set(key, {
        check: sameVisitor,
        submissionId: progress.surveySubmissionId,
      });
      progress.owner = this.#owner;
      const { persistence } = this.#host;
      // Never copy a cookie-only or in-memory visitor ID into local storage.
      if (persistence.disabled || !persistence.isLocal) {
        this.#memory.set(key, progress);
        return;
      }
    } else {
      this.#visitors.delete(key);
    }
    if (writeStorage("localStorage", key, JSON.stringify(progress))) {
      this.#memory.delete(key);
    } else {
      this.#memory.set(key, progress);
    }
  }
  clear(round: SurveyRound) {
    const key = keyOf(round);
    this.#visitors.delete(key);
    this.#memory.delete(key);
    writeStorage("localStorage", key, null);
  }
  isStarted(round: SurveyRound) {
    return this.read(round)?.surveySubmissionId !== undefined;
  }
  forget() {
    this.#memory.clear();
    this.#visitors.clear();
  }
}
