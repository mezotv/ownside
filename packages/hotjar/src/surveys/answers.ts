import { textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Question } from "./model.js";

/** What the visitor chose or wrote for one question. */
export interface Answer {
  comment?: string;
  index: number | null;
  text: string;
}
/** A list keeps the order in which the visitor chose the answers. */
export type Reply = Answer | Answer[];

const shortId = (uuid: string) => uuid.slice(0, 8);
const answersOf = (reply: Reply) => (Array.isArray(reply) ? reply : [reply]);

/** The upper limits of the first two groups of scores, such as detractors and passives. */
const scoreGroups = new Map([
  ["net-promoter-score", [6, 8]],
  ["rating-scale-5", [2, 3]],
  ["rating-scale-7", [3, 4]],
  ["reaction", [2, 3]],
]);
export const isScored = (type: string) => scoreGroups.has(type);
export const scoreGroup = (type: string, score: number) => {
  const limits = scoreGroups.get(type) ?? [];
  const group = limits.findIndex((limit) => score <= limit);
  return group === -1 ? limits.length : group;
};

/** Hotjar stores the answers as text, so keep the order of the members. */
export const describeReply = ({ uuid }: Question, reply: Reply) =>
  answersOf(reply).map(({ comment, text }): Fields => {
    const entries: [name: string, value: string][] = [
      ["questionUuid", shortId(uuid)],
      ["answer", text],
    ];
    if (comment) {
      entries.push(["comment", comment]);
    }
    return Object.fromEntries(entries);
  });

const written = /^(?:single-open-ended|email)/u;
/** Page scripts receive the answers without anything that the visitor typed. */
export const withoutWriting = (
  questions: readonly Question[],
  answers: readonly Fields[]
) =>
  answers.filter(({ questionUuid }) => {
    const question = questions.find(({ uuid }) =>
      uuid.startsWith(textOf(questionUuid) ?? " ")
    );
    return question !== undefined && !written.test(question.type);
  });

/** Find the next question. The number of questions stands for the end. */
export const nextIndex = (
  questions: readonly Question[],
  index: number,
  reply: Reply | undefined,
  skipped: boolean
) => {
  const question = questions[index];
  let step: Value = skipped ? question?.nextIfSkipped : question?.next;
  if (step === "byAnswer") {
    const chosen = reply && answersOf(reply)[0]?.index;
    step = question?.nextByAnswer[chosen ?? 0];
  }
  if (step === "thankYou") {
    return questions.length;
  }
  const target = /^question:(?<uuid>.*)$/u.exec(textOf(step) ?? "")?.groups
    ?.uuid;
  const position = questions.findIndex(({ uuid }) => uuid === target);
  return position === -1 ? index + 1 : position;
};
export const signalReply = (
  id: Value,
  { type, uuid }: Question,
  reply: Reply
) => ({
  id,
  questionUuid: shortId(uuid),
  type: type.replace("_", ""),
  ...(isScored(type) &&
    !Array.isArray(reply) &&
    reply.text && { answer: reply.text }),
});
