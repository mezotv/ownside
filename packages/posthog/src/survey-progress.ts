import { readStorage, writeStorage } from "@ownside/core/storage";

import type { Host } from "./host.js";
import { createId, isUuid } from "./identifiers.js";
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
  imported?: "linked" | "separate" | undefined;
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
const completedKey = (round: SurveyRound) =>
  // Older clients erase this prefix on reset and consent withdrawal too.
  roundKey("seenSurvey_finished:", round);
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
  const link = isText(saved.importedId) ? "linked" : undefined;
  return {
    hasSentAnswer:
      saved.hasSentAnswer === undefined
        ? undefined
        : saved.hasSentAnswer === true,
    imported: isText(saved.ownId) ? "separate" : link,
    lastQuestionIndex: numberOf(saved.lastQuestionIndex),
    owner: textOf(saved.owner),
    questionOrder: Array.isArray(saved.questionOrder)
      ? textsOf(saved.questionOrder)
      : undefined,
    questionSnapshots: Object.fromEntries(snapshots),
    responses: saved.responses ? Object.fromEntries(responses) : undefined,
    surveyLanguage: textOf(saved.surveyLanguage),
    surveySubmissionId:
      textOf(saved.ownId) ??
      textOf(saved.importedId) ??
      textOf(saved.surveySubmissionId),
    visitedIndices: listOf(saved.visitedIndices).filter(isNumber),
  };
};

// The shorter field names let us change a draft's link in place at full
// quota. Keep a copy of the answers even before the new form's first save.
const importFields = (id: string, state: "linked" | "separate") => ({
  imported: undefined,
  importedId: state === "linked" ? id : undefined,
  ownId: state === "separate" ? id : undefined,
  surveySubmissionId: undefined,
});

const isReservation = (text: string | null, slot: string) =>
  text === "legacy" || text === `legacy:${slot}`;

const retireImport = (slot: string) => {
  // Only retirement writes :end. A late import cannot undo a close.
  // Shrink in place first so even a failed marker write blocks resume.
  writeStorage("localStorage", slot, "");
  if (writeStorage("localStorage", `${slot}:end`, "")) {
    writeStorage("localStorage", slot, null);
  }
};

// A missing key confirms removal. A read exception says nothing about
// whether the visitor closed the form in another tab.
const unavailable = Symbol("unavailable");
const readDraft = (key: string) => globalThis.localStorage.getItem(key);

// Never write the round-wide slot. Deleting it closes the linked draft.
// Replacing it with another submission leaves the original independent.
const importDraft = (
  key: string,
  id: string,
  draft: Progress,
  text: string | null
): Progress | undefined => {
  const slot = `${key}:${id}`;
  const ended = () => readDraft(`${slot}:end`) !== null;
  if (ended()) {
    return;
  }
  // Once another submission took the old slot, it can no longer retire
  // this form, even if an older tab later writes the original ID again.
  if (draft.imported === "separate") {
    return draft;
  }
  const current = readDraft(key);
  const legacy = readProgress(current);
  const matches =
    legacy?.surveySubmissionId === id && legacy.owner === draft.owner;
  if (!matches) {
    if (!draft.imported) {
      return;
    }
    if (current === null) {
      retireImport(slot);
      return;
    }
    const replacement = legacy?.surveySubmissionId;
    if (!replacement || !isUuid(replacement) || replacement === id) {
      return;
    }
  }
  const imported = matches ? "linked" : "separate";
  if (draft.imported !== imported) {
    // Preserve fields outside the render model when linking an existing
    // submission copy, which may already occupy all remaining storage.
    const saved = recordOf(
      parseJson(isReservation(text, slot) ? current : (text ?? current))
    );
    const value = JSON.stringify({ ...saved, ...importFields(id, imported) });
    if (
      readDraft(slot) !== text ||
      readDraft(key) !== current ||
      !writeStorage("localStorage", slot, value)
    ) {
      return;
    }
  }
  if (ended()) {
    return;
  }
  return { ...draft, imported };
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
  readonly #held = new Set<string>();
  readonly #finished = new Set<string>();
  readonly #retired = new Set<string>();
  readonly #host: Host;
  // Several inline forms can be active in the same round.
  readonly #submissions = new Map<
    string,
    Map<
      string,
      {
        check: SurveyVisitor;
        snapshot: Progress;
        dirty: boolean;
        persisted: boolean;
        imported: boolean;
      }
    >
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

  get #local() {
    const { persistence } = this.#host;
    return !persistence.disabled && persistence.isLocal;
  }

  #stored(key: string, owner: string, id?: string, available = false) {
    const previous = id ? this.#submissions.get(key)?.get(id) : undefined;
    if (id && this.#retired.has(`${key}:${id}`)) {
      return;
    }
    if (this.#local) {
      try {
        const stored = this.#lookupStored(key, owner, id, available);
        if (
          !stored &&
          id &&
          previous?.persisted &&
          !previous.imported &&
          !available
        ) {
          // Never revive a confirmed removal from the memory fallback.
          this.#retired.add(`${key}:${id}`);
        }
        return stored;
      } catch {
        // Access to the storage object or an individual key can throw.
      }
    }
    // Only an open form can fall back to a previously saved snapshot.
    // After release another tab may have closed it. Imported submissions
    // also need confirmation from the older client's storage on every use.
    if (
      previous?.imported ||
      (previous?.persisted && !this.#held.has(`${key}:${id}`))
    ) {
      return;
    }
    return unavailable;
  }

  #lookupStored(key: string, owner: string, id?: string, available = false) {
    const legacy = readProgress(readDraft(key));
    const legacyId =
      legacy?.owner === owner ? legacy.surveySubmissionId : undefined;
    const lookup = (candidate: string) => {
      const slot = `${key}:${candidate}`;
      if (this.#retired.has(slot) || (available && this.#held.has(slot))) {
        return;
      }
      const text = readDraft(slot);
      const source = legacyId === candidate;
      const linked = readDraft(`${slot}:imported`) === "true";
      if (linked && text === null) {
        return;
      }
      const reserved = isReservation(text, slot);
      const draft =
        source && (text === null || reserved) ? legacy : readProgress(text);
      if (draft?.owner !== owner || draft.surveySubmissionId !== candidate) {
        return;
      }
      if (!source && linked && !draft.imported) {
        return importDraft(
          key,
          candidate,
          { ...draft, imported: "linked" },
          text
        );
      }
      return source || draft.imported
        ? importDraft(key, candidate, draft, text)
        : draft;
    };
    if (id) {
      return lookup(id);
    }
    // Submission IDs are time-ordered UUIDs. Prefer the newest scoped
    // draft before falling back to a matching round-wide record.
    const prefix = `${key}:`;
    const ids = Object.keys(globalThis.localStorage)
      .filter((name) => name.startsWith(prefix))
      .map((name) => name.slice(prefix.length))
      .filter(isUuid)
      .toSorted((first, second) => second.localeCompare(first));
    for (const candidate of ids) {
      const draft = lookup(candidate);
      if (draft) {
        return draft;
      }
    }
    if (legacyId && isUuid(legacyId) && !ids.includes(legacyId)) {
      return lookup(legacyId);
    }
  }

  #remember(
    key: string,
    id: string,
    check: SurveyVisitor,
    snapshot: Progress,
    dirty: boolean
  ) {
    let submissions = this.#submissions.get(key);
    if (!submissions) {
      submissions = new Map();
      this.#submissions.set(key, submissions);
    }
    // Unqualified reads follow the last active form on this page.
    // Keep checking a previously saved draft even if a later write hit
    // quota and only its latest answers are in memory.
    const previous = submissions.get(id);
    const persisted = !dirty || previous?.persisted === true;
    const imported = Boolean(snapshot.imported || previous?.imported);
    submissions.delete(id);
    submissions.set(id, { check, dirty, imported, persisted, snapshot });
  }

  /** Another tab may have completed or dismissed this submission. */
  active(round: SurveyRound, id: string) {
    const key = keyOf(round);
    return (
      !this.#submissions.get(key)?.get(id)?.persisted ||
      this.#stored(key, this.#owner, id) !== undefined
    );
  }

  /** A live form keeps its submission until it is disposed. */
  hold(round: SurveyRound, signal: AbortSignal, completed = false) {
    const progress = completed ? undefined : this.#read(round, undefined, true);
    const id = progress?.surveySubmissionId ?? createId();
    const slot = `${keyOf(round)}:${id}`;
    this.#held.add(slot);
    signal.addEventListener("abort", () => this.#held.delete(slot), {
      once: true,
    });
    return { id, progress };
  }

  #lookup(key: string, submissionId?: string, available = false) {
    const submissions = this.#submissions.get(key);
    const id =
      submissionId ??
      (submissions &&
        [...submissions.keys()].findLast(
          (candidate) => !available || !this.#held.has(`${key}:${candidate}`)
        ));
    return { id, previous: id ? submissions?.get(id) : undefined };
  }

  read(round: SurveyRound, submissionId?: string) {
    return this.#read(round, submissionId, false);
  }

  #read(
    round: SurveyRound,
    submissionId: string | undefined,
    available: boolean
  ) {
    const key = keyOf(round);
    const { id, previous } = this.#lookup(key, submissionId, available);
    if (previous && !previous.check()) {
      this.clear(round, id);
      return;
    }
    const check = previous?.check ?? this.visitor();
    const owner = this.#owner;
    const current =
      previous && !previous.persisted
        ? unavailable
        : this.#stored(key, owner, id, available);
    if (!current) {
      return;
    }
    // Prefer fresh storage unless a local edit has not been saved. Keep
    // the last known answers for a later dismissal without storage access.
    const saved =
      current === unavailable || previous?.dirty ? previous?.snapshot : current;
    if (
      !saved?.surveySubmissionId ||
      saved.owner !== owner ||
      (id && saved.surveySubmissionId !== id)
    ) {
      return;
    }
    this.#remember(
      key,
      saved.surveySubmissionId,
      check,
      saved,
      previous?.dirty ?? false
    );
    return { ...saved, sameVisitor: check };
  }

  write(round: SurveyRound, progress: Progress, check = this.visitor()) {
    const key = keyOf(round);
    const id = progress.surveySubmissionId;
    if (!id || !check()) {
      return;
    }
    const draft = { ...progress, owner: this.#owner };
    const previous = this.#submissions.get(key)?.get(id);
    const current = previous?.persisted
      ? this.#stored(key, draft.owner, id)
      : draft;
    if (!current) {
      return;
    }
    const state = current === unavailable ? undefined : current.imported;
    const stored =
      this.#local &&
      current !== unavailable &&
      writeStorage(
        "localStorage",
        `${key}:${id}`,
        JSON.stringify(state ? { ...draft, ...importFields(id, state) } : draft)
      );
    this.#remember(key, id, check, { ...draft, imported: state }, !stored);
  }

  clear(round: SurveyRound, id: string | undefined) {
    const key = keyOf(round);
    const submissions = this.#submissions.get(key);
    const draft = id ? submissions?.get(id) : undefined;
    if (!id || !submissions?.delete(id)) {
      return;
    }
    if (!submissions.size) {
      this.#submissions.delete(key);
    }
    const slot = `${key}:${id}`;
    if (!this.#local) {
      // Do not resume a completed draft if persistence returns on this page.
      if (draft?.persisted) {
        this.#retired.add(slot);
      }
      return;
    }
    if (draft?.imported) {
      this.#retired.add(slot);
      retireImport(slot);
      return;
    }
    if (!writeStorage("localStorage", slot, null)) {
      this.#retired.add(slot);
    }
  }

  finish(round: SurveyRound) {
    const key = completedKey(round);
    if (!this.#local || !writeStorage("localStorage", key, "true")) {
      this.#finished.add(key);
    }
  }

  finished(round: SurveyRound) {
    const key = completedKey(round);
    return (
      this.#finished.has(key) ||
      (this.#local && readStorage("localStorage", key) === "true")
    );
  }

  isStarted(round: SurveyRound) {
    return this.read(round)?.surveySubmissionId !== undefined;
  }
  forget() {
    this.#finished.clear();
    this.#retired.clear();
    this.#submissions.clear();
  }
}
