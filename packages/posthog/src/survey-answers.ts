import type { Survey } from "./survey-model.js";
import { isMissing, isText } from "./values.js";
import type { Properties, Value } from "./values.js";

export type Answer = string | number | string[] | null;
/** Answers by property name, such as $survey_response_<question id>. */
export type Answers = Record<string, Answer>;

export const answerName = (id: string) => `$survey_response_${id}`;

export const isAnswered = (answer: Answer | undefined) => {
  if (isMissing(answer)) {
    return false;
  }
  if (isText(answer)) {
    return answer.trim() !== "";
  }
  return !Array.isArray(answer) || answer.length > 0;
};
export const hasAnswer = (answers: Answers = {}) =>
  Object.values(answers).some(isAnswered);

/** Properties that name the survey on each of its events. */
export const nameSurvey = (
  { id, name, raw }: Survey,
  sessionRecordingUrl: string | undefined
): Properties => ({
  $survey_id: id,
  $survey_iteration: raw.current_iteration,
  $survey_iteration_start_date: raw.current_iteration_start_date,
  $survey_name: name,
  sessionRecordingUrl,
});

export interface Submission {
  answers?: Answers | undefined;
  language?: string | undefined;
  /** Question texts as the visitor saw them, by question ID. */
  snapshots?: Record<string, string> | undefined;
  submissionId?: string | undefined;
}

const olderNames = ({ questions }: Survey, answers: Answers) =>
  Object.fromEntries(
    questions.flatMap(({ id, originalIndex }) => {
      const answer = id ? answers[answerName(id)] : null;
      if (originalIndex === undefined || answer === undefined) {
        return [];
      }
      const suffix = originalIndex === 0 ? "" : `_${originalIndex}`;
      return [[`$survey_response${suffix}`, answer] as const];
    })
  );

const copyOf = (answer: Answer | undefined) =>
  Array.isArray(answer) ? [...answer] : answer;
/** Describe what the visitor answered so far. */
export const describeAnswers = (
  survey: Survey,
  { answers = {}, language, snapshots = {}, submissionId }: Submission,
  status: Record<string, Value>
): Properties => ({
  $survey_submission_id: submissionId,
  ...status,
  ...(language && { $survey_language: language }),
  $survey_questions: survey.questions.map(({ id, text }) => ({
    id,
    question: snapshots[id ?? ""] ?? text,
    // Events keep only the first use of a shared list.
    response: id ? copyOf(answers[answerName(id)]) : null,
  })),
  ...answers,
  ...olderNames(survey, answers),
});
