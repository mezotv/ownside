import type { Fields } from "@ownside/core/values";
import { fieldsOf, listOf } from "@ownside/core/values";

import { contentOf } from "./content-markup.js";
import type { EngagementHost } from "./engagement.js";
import type { LoadFace } from "./survey-choices.js";
import {
  faceChoices,
  numberChoices,
  starChoices,
  thumbChoices,
} from "./survey-choices.js";
import type { SurveyContext, SurveyStep } from "./survey-parts.js";
import {
  createChoiceStep,
  createContentStep,
  createRatingStep,
  createTextStep,
} from "./survey-questions.js";
import type { ScoreKind } from "./survey-score.js";
import { ScoreStep } from "./survey-score.js";

const byOrder = (one: Fields, other: Fields) =>
  Number(one.sequenceNumber) - Number(other.sequenceNumber);
export const ordered = (values: Fields[string]) =>
  listOf(values)
    .map((item) => fieldsOf(item))
    .toSorted(byOrder);

const cloneOf = (face: Element) => document.importNode(face, true);
/** Load each face once. It passes the same checks as other markup. */
export const faceLoader = ({
  settings,
  transport,
}: EngagementHost): LoadFace => {
  const loaded = new Map<string, Element>();
  return (name, onLoaded) => {
    const known = loaded.get(name);
    if (known) {
      onLoaded(cloneOf(known));
      return;
    }
    const work = async () => {
      const text = await transport.readText(
        `${settings.content}/images/${name}.svg`
      );
      const [face] = contentOf(text ?? "", settings).children;
      if (face) {
        loaded.set(name, face);
        onLoaded(cloneOf(face));
      }
    };
    void work();
  };
};

const range = (first: number, count: number) =>
  Array.from({ length: count }, (_, index) => first + index);
const scoreKindOf = (
  type: string,
  { surveyScoreType, type: stepType }: Fields,
  load: LoadFace
): ScoreKind | undefined => {
  if (stepType === "BOOLEAN") {
    return { choices: thumbChoices, kind: "boolean", scores: [0, 1] };
  }
  if (type === "IN_APP_SURVEY_NPS") {
    return {
      choices: numberChoices(0, 11),
      kind: "number",
      scores: range(0, 11),
    };
  }
  if (type === "IN_APP_CES_SURVEY") {
    return {
      choices: numberChoices(1, 7),
      kind: "number",
      scores: range(1, 7),
    };
  }
  if (type !== "IN_APP_RATING_SURVEY") {
    return undefined;
  }
  return surveyScoreType === "SMILEY"
    ? { choices: faceChoices(load), kind: "rating", scores: [1, 3, 5] }
    : { choices: starChoices, kind: "rating", scores: range(1, 5) };
};

export interface StepTasks {
  onContentRead: (isLast: boolean) => void;
  onScore: () => void;
  onQuestion: () => void;
}
/** Build the steps of a survey in their order. */
export const createSteps = (
  context: SurveyContext,
  load: LoadFace,
  { onContentRead, onQuestion, onScore }: StepTasks
): SurveyStep[] => {
  const { content, type } = context.engagement;
  const list = ordered(content.steps);
  const hasQuestions = type === "IN_APP_MULTIPLE_QUESTION_SURVEY";
  const isBeforeEnd = (index: number) =>
    index === list.length - 2 && list[index + 1]?.type === "CONTENT";
  let number = 1;
  return list.flatMap((fields, index): SurveyStep[] => {
    const isFinal = index === list.length - 1;
    const isLast = isFinal || (isBeforeEnd(index) && !hasQuestions);
    const asksContact =
      (isLast || (isBeforeEnd(index) && hasQuestions)) &&
      Boolean(content.showContactMeMessage);
    const view = { asksContact, isLast };
    const options = { context, fields, number, onSubmit: onQuestion, view };
    switch (fields.type) {
      case "CONTENT": {
        const onSubmit = () => onContentRead(isFinal);
        return [createContentStep({ ...options, onSubmit })];
      }
      case "SCORE":
      case "BOOLEAN": {
        const kind = scoreKindOf(type, fields, load);
        return kind
          ? [new ScoreStep(fields, context, kind, view, onScore)]
          : [];
      }
      case "MULTIPLE_CHOICE_QUESTION": {
        number += 1;
        return [createChoiceStep(options)];
      }
      case "OPEN_TEXT": {
        number += 1;
        return [createTextStep(options)];
      }
      case "DYNAMIC_RATING_STEP": {
        number += 1;
        return [createRatingStep(options)];
      }
      default: {
        return [];
      }
    }
  });
};
