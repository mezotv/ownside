import { answerName, isAnswered } from "./survey-answers.js";
import type { Answer, Answers } from "./survey-answers.js";
import type { Survey, SurveyQuestion } from "./survey-model.js";
import type { Progress } from "./survey-progress.js";
import { isMissing, isNumber, leadingNumber, recordOf } from "./values.js";
import type { Value } from "./values.js";

/** The survey has no further question. */
export const end = "end";
export type Step = number | typeof end;

const inOrder = ["negative", "neutral", "positive"];
/** Name the group that a rating belongs to, as PostHog's branching rules do. */
const ratingGroup = (rating: number, scale: number) => {
  if (scale === 2) {
    return rating === 1 ? "positive" : "negative";
  }
  if (scale === 10) {
    if (rating <= 6) {
      return "detractors";
    }
    return rating <= 8 ? "passives" : "promoters";
  }
  const middle = (scale + 1) / 2;
  return inOrder[Math.sign(rating - middle) + 1] ?? "";
};
const answerKey = (question: SurveyQuestion, answer: Answer) => {
  if (question.type === "rating") {
    return isNumber(answer) ? ratingGroup(answer, question.scale) : undefined;
  }
  if (question.type !== "single_choice") {
    return;
  }
  const index = question.choices.indexOf(String(answer));
  const isOpen = index === -1 && question.hasOpenChoice;
  return String(isOpen ? question.choices.length - 1 : index);
};
const isStep = (value: Value): value is Step =>
  value === end || Number.isInteger(value);

/** Find the question that follows an answer. */
export const nextStep = (
  { questions }: Survey,
  index: number,
  answer: Answer
): Step => {
  const following = index + 1 < questions.length ? index + 1 : end;
  const question = questions[index];
  if (!question) {
    return end;
  }
  const { branching } = question;
  if (branching.type === end) {
    return end;
  }
  if (branching.type === "specific_question") {
    return isStep(branching.index) && branching.index !== end
      ? branching.index
      : following;
  }
  if (
    branching.type !== "response_based" ||
    (question.optional && isMissing(answer))
  ) {
    return following;
  }
  const target = recordOf(branching.responseValues)[
    answerKey(question, answer) ?? ""
  ];
  return isStep(target) ? target : following;
};

/** Return a random order that differs from the given one when it can. */
export const shuffle = <Item>(items: readonly Item[]) => {
  const mixed = [...items];
  for (let last = mixed.length - 1; last > 0; last -= 1) {
    const chosen = Math.floor(Math.random() * (last + 1));
    const [moved] = mixed.splice(chosen, 1, ...mixed.slice(last, last + 1));
    if (moved !== undefined) {
      mixed[last] = moved;
    }
  }
  const isSame = mixed.every((item, index) => item === items[index]);
  return isSame ? mixed.toReversed() : mixed;
};

const byIds = (
  { questions }: Survey,
  ids: readonly string[] | undefined
): SurveyQuestion[] | undefined => {
  if (ids?.length !== questions.length || new Set(ids).size !== ids.length) {
    return;
  }
  const ordered = ids.flatMap((id) =>
    questions.filter((question) => question.id === id)
  );
  return ordered.length === questions.length ? ordered : undefined;
};
/** Choose the order of the questions. A visitor who returns keeps the earlier one. */
export const orderQuestions = (
  survey: Survey,
  progress: Pick<Progress, "questionOrder"> | undefined
) => {
  const { appearance, partial, questions } = survey;
  if (questions.some(({ branching }) => branching.type)) {
    return questions;
  }
  if (progress) {
    return byIds(survey, progress.questionOrder) ?? questions;
  }
  return appearance.shuffleQuestions === true && !partial
    ? shuffle(questions)
    : questions;
};
export const idsOf = (questions: readonly SurveyQuestion[]) => {
  const ids = questions.flatMap(({ id }) => (id ? [id] : []));
  return ids.length === questions.length ? ids : undefined;
};

const validIndexes = (texts: readonly string[], { choices }: SurveyQuestion) =>
  texts
    .map(leadingNumber)
    .map(Math.trunc)
    .filter((index) => index >= 0 && index < choices.length);
const prefillAnswer = (
  question: SurveyQuestion,
  texts: readonly string[]
): Answer | undefined => {
  const { choices, scale, type } = question;
  if (type === "single_choice") {
    const [index] = validIndexes(texts.slice(0, 1), question);
    return index === undefined ? undefined : choices[index];
  }
  if (type === "multiple_choice") {
    const chosen = validIndexes(texts, question).flatMap((index) =>
      choices.slice(index, index + 1)
    );
    return chosen.length > 0 ? [...new Set(chosen)] : undefined;
  }
  if (type !== "rating") {
    return;
  }
  const rating = Math.trunc(leadingNumber(texts[0] ?? ""));
  return rating >= (scale === 10 ? 0 : 1) && rating <= scale
    ? rating
    : undefined;
};

/** Answers that the page or its address gives, by question number. */
export type Prefill = ReadonlyMap<number, readonly string[]>;
/** Read answers such as ?q0=1&q1=2&q1=3 from the page's address. */
export const prefillFromAddress = (search = location.search): Prefill => {
  const found = new Map<number, string[]>();
  for (const [name, value] of new URLSearchParams(search)) {
    const index = /^q(?<index>\d+)$/u.exec(name)?.groups?.index;
    if (index) {
      const known = found.get(Number(index)) ?? [];
      found.set(Number(index), [...known, value]);
    }
  }
  return found;
};

export interface Prefilled {
  answers: Answers;
  /** Answers to questions that move on without a button. */
  given: Answers;
  next: Step;
  visited: number[];
}
/** Turn given answers into progress, and pass the questions that need no button. */
export const applyPrefill = (
  survey: Survey,
  prefill: Prefill
): Prefilled | undefined => {
  const answers: Answers = {};
  const known = new Set<number>();
  for (const [index, question] of survey.questions.entries()) {
    const texts = prefill.get(index);
    const answer = texts && question.id && prefillAnswer(question, texts);
    if (answer !== undefined && answer !== "" && question.id) {
      answers[answerName(question.id)] = answer;
      known.add(index);
    }
  }
  if (known.size === 0) {
    return;
  }
  const given: Answers = {};
  const visited: number[] = [];
  let next: Step = 0;
  // Rules can form a loop, so the walk is bounded.
  while (next !== end && known.has(next) && visited.length <= known.size) {
    const question: SurveyQuestion | undefined = survey.questions[next];
    if (!question?.skipsButton || !question.id) {
      break;
    }
    const name = answerName(question.id);
    const answer = answers[name] ?? null;
    given[name] = answer;
    visited.push(next);
    next = nextStep(survey, next, answer);
  }
  return { answers, given, next, visited };
};

/** Keep the answers to questions on the visitor's path. */
export const answersOnPath = (
  answers: Answers,
  questions: readonly SurveyQuestion[],
  visited: readonly number[]
) => {
  const names = new Set(
    visited.flatMap((index) => {
      const id = questions[index]?.id;
      return id ? [answerName(id)] : [];
    })
  );
  return Object.fromEntries(
    Object.entries(answers).filter(([name]) => names.has(name))
  );
};
export const recordAnswer = (
  answers: Answers,
  id: string,
  answer: Answer
): Answers => ({
  ...answers,
  [answerName(id)]: isAnswered(answer) ? answer : null,
});
