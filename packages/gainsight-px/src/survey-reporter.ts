import type { Fields, Value } from "@ownside/core/values";

import type { DesktopReports } from "./desktop-reports.js";
import type { Engagement, EngagementHost } from "./engagement.js";
import { publicFacts } from "./engagement.js";
import { fullStoryFacts } from "./full-story.js";
import type { SurveyAnswer, SurveyStep } from "./survey-parts.js";
import { isBlank } from "./text.js";

const groupOf = (score: number) => {
  if (score > 8) {
    return "Promoter";
  }
  return score > 6 ? "Passive" : "Detractor";
};
export interface Delivery {
  /** Whether the person may be written to. Null when nobody asked. */
  contact: boolean | null;
  isLast: boolean;
}
export interface PageDelivery extends Delivery {
  /** Whether no page with questions follows. */
  isLastQuestion: boolean;
}

const questionOf = (
  { id, type }: SurveyStep,
  { choices, comment, labels = [], selected }: SurveyAnswer
): Fields => {
  if (type === "MULTIPLE_CHOICE_QUESTION") {
    return { questionType: type, selectionIds: choices, stepId: id };
  }
  return type === "DYNAMIC_RATING_STEP"
    ? { comment, labels, questionType: "SCORE", score: selected, stepId: id }
    : { comment, questionType: type, stepId: id };
};
/** Sends the answers of one survey. */
export class SurveyReporter {
  readonly #desktop: DesktopReports;
  readonly #engagement: Engagement;
  readonly #host: EngagementHost;
  constructor(
    engagement: Engagement,
    host: EngagementHost,
    desktop: DesktopReports
  ) {
    this.#desktop = desktop;
    this.#engagement = engagement;
    this.#host = host;
  }
  #facts(): Fields {
    const { fields, origin } = this.#engagement;
    const { accountId, activationType, contentLocale } = fields;
    return {
      ...this.#host.visitor.facts,
      ...fullStoryFacts(this.#host.settings),
      ...(accountId && { acci: accountId }),
      ...Object.fromEntries([
        ["exi", fields.executionId],
        ["ext", fields.executionTimestamp],
        ["at", activationType || "a"],
        ["cl", contentLocale],
      ]),
      ...this.#host.webContext(),
      ...(activationType === "kc" && origin),
    };
  }
  #send(path: string, body: Value, extra: Fields = {}) {
    const { settings, transport } = this.#host;
    transport.send(`${settings.api}/v1/engagement/survey${path}`, {
      body,
      isJson: true,
      parameters: { ...this.#facts(), ...extra },
    });
  }
  #body(details: Fields): Fields {
    const { content, id } = this.#engagement;
    return {
      ...Object.fromEntries([
        ["ei", id],
        ["ecoi", content.id],
        ["ent", content.contentType],
      ]),
      ...details,
      ...Object.fromEntries([["gcx", this.#host.globalContext.value]]),
    };
  }
  /** Send the scores of a survey in one request, and tell the page. */
  scores(answers: { answer: SurveyAnswer; step: SurveyStep }[]) {
    const questions = answers.map(({ answer, step }): Fields => ({
      comment: answer.comment,
      labels: answer.labels ?? [],
      questionType: step.type,
      score: answer.selected,
      stepId: step.id,
    }));
    const contact = answers.at(-1)?.answer.contact ?? null;
    this.#answer("", this.#body({ contactMeAllowed: contact, questions }));
    for (const question of questions) {
      this.#responded(question);
    }
    this.completed();
  }
  #responded({ comment, score }: Fields) {
    const isNps = this.#engagement.type === "IN_APP_SURVEY_NPS";
    this.#host.hub.emit("surveyResponded", {
      ...publicFacts(this.#engagement, "Responded"),
      score,
      ...(isNps && { scoreType: groupOf(Number(score)) }),
      ...(!isBlank(comment) && { comment }),
    });
  }
  completed() {
    this.#host.hub.emit(
      "engagementCompleted",
      publicFacts(this.#engagement, "Completed")
    );
  }
  #delivery(
    step: SurveyStep,
    answer: SurveyAnswer,
    { contact, isLast }: Delivery
  ) {
    return this.#body({
      contactMeAllowed: contact,
      lastStep: isLast,
      ...(step.type !== "CONTENT" && {
        questions: [questionOf(step, answer)],
      }),
    });
  }
  /** Send answers. The app adds its facts to them. */
  #answer(path: string, body: Fields) {
    const desktop = this.#desktop;
    if (desktop.isOn) {
      const facts = desktop.fieldsOf(this.#facts());
      desktop.send(`survey${path}`, { ...body, ...facts });
    } else {
      this.#send(path, body);
    }
  }
  /** Send the answer to one question. */
  step(step: SurveyStep, answer: SurveyAnswer, delivery: Delivery) {
    this.#answer("/step", this.#delivery(step, answer, delivery));
  }
  /** Send the answers of one page. */
  page(steps: SurveyStep[], delivery: PageDelivery) {
    this.#send(
      "/page",
      steps.map((step) => this.#delivery(step, step.read(), delivery)),
      { lqsp: delivery.isLastQuestion }
    );
  }
  /** Say that a page without questions ended the survey. */
  ended(step: SurveyStep, delivery: Delivery) {
    this.#send("/completed", this.#delivery(step, {}, delivery), {
      lqsp: true,
    });
  }
}
