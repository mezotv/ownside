import { element } from "@ownside/widget/dom";

import type { Host } from "./host.js";
import { answerName, hasAnswer } from "./survey-answers.js";
import type { Answer, Answers } from "./survey-answers.js";
import {
  answersOnPath,
  end,
  idsOf,
  nextStep,
  orderQuestions,
  recordAnswer,
} from "./survey-flow.js";
import type { Survey, SurveyQuestion } from "./survey-model.js";
import { closeButton } from "./survey-parts.js";
import type { Progress, ProgressStore } from "./survey-progress.js";
import { createQuestion } from "./survey-questions.js";
import type { QuestionView } from "./survey-questions.js";
import type { SurveyReport, SurveyVisitor } from "./survey-report.js";
import type { Properties } from "./values.js";

const focusDelay = 100;

export interface SurveyParts {
  host: Host;
  progress: ProgressStore;
  report: SurveyReport;
}
export interface FormOptions {
  sameVisitor: SurveyVisitor | undefined;
  isPopup: boolean;
  language: string | undefined;
  onClose: () => void;
  onInactive: () => void;
  properties: Properties | undefined;
  submissionId: string;
  survey: Survey;
}

/** Ask one question at a time, and send or store each answer. */
export class SurveyForm {
  readonly #parts: SurveyParts;
  readonly #options: FormOptions;
  readonly #box = element("div", { class: "survey-box" });
  readonly #order: readonly (string | undefined)[];
  readonly element = element("form", {
    class: "survey-form",
    name: "surveyForm",
  });
  #survey: Survey;
  #language: string | undefined;
  #questions: SurveyQuestion[];
  #view: QuestionView | undefined;
  #answers: Answers;
  #snapshots: Record<string, string>;
  #index: number;
  #visited: number[];
  #hasSentAnswer: boolean;
  #isDone = false;
  #focusTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(parts: SurveyParts, options: FormOptions) {
    this.#parts = parts;
    this.#options = options;
    this.#survey = options.survey;
    this.#language = options.language;
    const { questions } = options.survey;
    const progress = this.#resume();
    this.#questions = orderQuestions(options.survey, progress);
    this.#order = this.#questions.map(({ id }) => id);
    this.#answers = progress?.responses ?? {};
    this.#snapshots = progress?.questionSnapshots ?? {};
    this.#index = progress?.lastQuestionIndex ?? 0;
    this.#visited = (progress?.visitedIndices ?? []).filter(
      (index) => index >= 0 && index < questions.length
    );
    this.#hasSentAnswer =
      progress?.hasSentAnswer ?? hasAnswer(progress?.responses);
    this.element.addEventListener("submit", (event) => event.preventDefault());
    this.#render();
  }
  #resume(): Progress | undefined {
    const { progress: store } = this.#parts;
    const progress = store.read(this.#survey, this.#options.submissionId);
    const index = progress?.lastQuestionIndex ?? 0;
    if (index >= 0 && index < this.#survey.questions.length) {
      return progress;
    }
    store.clear(this.#survey, this.#options.submissionId);
  }

  /** Show the same step in another language, and keep what was typed. */
  update(survey: Survey, language: string | undefined) {
    const draft = this.#view?.draft?.();
    this.#survey = survey;
    this.#language = language;
    const known = this.#order.flatMap((id) =>
      survey.questions.filter((question) => question.id === id).slice(0, 1)
    );
    this.#questions =
      known.length === survey.questions.length ? known : survey.questions;
    this.#render(draft);
  }
  dispose() {
    clearTimeout(this.#focusTimer);
    this.element.remove();
  }

  #render(draft?: Answer) {
    const question = this.#questions[this.#index];
    const { isPopup, onClose } = this.#options;
    const { appearance, questions } = this.#survey;
    if (!question) {
      this.element.replaceChildren();
      return;
    }
    const isOnlyLink =
      isPopup &&
      question.type === "link" &&
      question.hidesButton &&
      questions.length === 1;
    const canGoBack =
      appearance.allowGoBack === true && this.#visited.length > 0;
    const saved = question.id && this.#answers[answerName(question.id)];
    this.#view = createQuestion({
      appearance,
      hidesLink: isOnlyLink,
      index: this.#index,
      initial: draft === undefined ? (saved ?? undefined) : draft,
      onBack: canGoBack ? () => this.#goBack() : undefined,
      onSubmit: (answer) => this.#submit(question, answer),
      question,
    });
    this.#box.dataset.questionIndex = String(this.#index);
    this.#box.replaceChildren(...(this.#view?.nodes ?? []));
    // A survey without any button must stay closable.
    const isClosable =
      isPopup && (appearance.hideCancelButton !== true || isOnlyLink);
    this.element.replaceChildren(
      ...(isClosable ? [closeButton(onClose)] : []),
      this.#box
    );
    clearTimeout(this.#focusTimer);
    if (!appearance.disableAutofocus) {
      const { focus } = this.#view ?? {};
      this.#focusTimer = setTimeout(() => focus?.(), focusDelay);
    }
  }
  #warn() {
    this.#box.querySelector('[role="alert"]')?.remove();
    this.#box.prepend(
      element(
        "p",
        { role: "alert" },
        "Your response could not be sent. Please try again later."
      )
    );
  }

  #save() {
    this.#parts.progress.write(
      this.#survey,
      {
        hasSentAnswer: this.#hasSentAnswer,
        lastQuestionIndex: this.#index,
        questionOrder: idsOf(this.#questions),
        questionSnapshots: this.#snapshots,
        responses: this.#answers,
        surveyLanguage: this.#language ?? null,
        surveySubmissionId: this.#options.submissionId,
        visitedIndices: this.#visited,
      },
      this.#options.sameVisitor
    );
  }
  #current() {
    if (
      (!this.#options.sameVisitor || this.#options.sameVisitor()) &&
      this.#parts.progress.active(this.#survey, this.#options.submissionId)
    ) {
      return true;
    }
    this.#options.onInactive();
    return false;
  }
  #goBack() {
    if (!this.#current()) {
      return;
    }
    const previous = this.#visited.at(-1);
    if (previous === undefined) {
      return;
    }
    this.#visited = this.#visited.slice(0, -1);
    this.#index = previous;
    this.#save();
    this.#render();
  }
  #submit(question: SurveyQuestion, answer: Answer) {
    if (this.#isDone || !this.#current()) {
      return;
    }
    if (!this.#parts.host.capturing) {
      this.#warn();
      return;
    }
    const { id, text } = question;
    if (!id) {
      this.#parts.host.log.error("A survey question has no ID.");
      return;
    }
    const survey = this.#survey;
    this.#answers = recordAnswer(this.#answers, id, answer);
    this.#snapshots = { ...this.#snapshots, [id]: text };
    const saved = this.#answers[answerName(id)] ?? null;
    const step = nextStep(survey, this.#index, saved);
    const visited = [...this.#visited, this.#index];
    const answers = answersOnPath(this.#answers, this.#questions, visited);
    const answered = hasAnswer(answers);
    const isCompleted = step === end;
    const sends =
      isCompleted || (survey.partial && (this.#hasSentAnswer || answered));
    this.#hasSentAnswer ||= sends && answered;
    this.#isDone = isCompleted;
    if (!isCompleted) {
      this.#visited = visited;
      this.#index = step;
      this.#save();
    }
    if (sends) {
      this.#parts.report.sent(
        survey,
        {
          answers,
          language: this.#language,
          snapshots: this.#snapshots,
          submissionId: this.#options.submissionId,
        },
        isCompleted,
        this.#options.properties,
        this.#options.sameVisitor
      );
    }
    if (!isCompleted) {
      this.#render();
    }
  }
}
