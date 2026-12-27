import type { FeatureFlags } from "./flags.js";
import type { Host } from "./host.js";
import { describeAnswers, hasAnswer, nameSurvey } from "./survey-answers.js";
import type { Submission } from "./survey-answers.js";
import type { Survey } from "./survey-model.js";
import { claimAbandoned } from "./survey-progress.js";
import type { Progress, ProgressStore } from "./survey-progress.js";
import {
  interactionName,
  markSeen,
  markShown,
  surveyEvents,
} from "./survey-state.js";
import type { Properties } from "./values.js";

/** Page events that PostHog's surveys dispatch on window. */
export const pageEvents = {
  closed: "PHSurveyClosed",
  open: "ph:show_survey_widget",
  sent: "PHSurveySent",
  shown: "PHSurveyShown",
} as const;
export interface SurveyEventDetail {
  position?: Record<string, string>;
  surveyId: string;
}
export const announce = (name: string, detail: SurveyEventDetail) =>
  window.dispatchEvent(new CustomEvent(name, { detail }));

/** Check both the queued visitor and, once built, the response event's owner. */
export type SurveyVisitor = (properties?: Properties) => boolean;

/** Send what visitors do with a survey. */
export class SurveyReport {
  readonly #host: Host;
  readonly #flags: FeatureFlags;
  readonly #progress: ProgressStore;

  constructor(host: Host, flags: FeatureFlags, progress: ProgressStore) {
    this.#host = host;
    this.#flags = flags;
    this.#progress = progress;
  }
  get #replayUrl() {
    const { config, router, session } = this.#host;
    const id = session?.check(true).sessionId;
    return id
      ? router.url("ui", `/project/${config.token}/replay/${id}`)
      : undefined;
  }

  shown(survey: Survey, language: string | undefined, isSilent: boolean) {
    markShown();
    window.dispatchEvent(new Event(pageEvents.shown));
    if (!isSilent) {
      this.#host.capture(surveyEvents.shown, {
        ...nameSurvey(survey, this.#replayUrl),
        ...(language && { $survey_language: language }),
      });
    }
  }
  sent(
    survey: Survey,
    submission: Submission,
    isCompleted: boolean,
    extra: Properties | undefined,
    sameVisitor?: SurveyVisitor
  ) {
    if (!this.#host.capturing || (sameVisitor && !sameVisitor())) {
      return;
    }
    if (!sameVisitor) {
      markSeen(survey);
    }
    if (isCompleted) {
      this.#progress.clear(survey);
    }
    // Capture reconciles the cookie while building the event. Validate the resulting ID
    // before the engine marks this survey seen or sends any answers.
    let rejectedVisitor = false;
    const resolved = (properties: Properties) => {
      rejectedVisitor = sameVisitor?.(properties) === false;
      return !rejectedVisitor;
    };
    const captured = this.#host.capture(
      surveyEvents.sent,
      {
        ...nameSurvey(survey, this.#replayUrl),
        ...describeAnswers(survey, submission, {
          $survey_completed: isCompleted,
        }),
        ...extra,
        $set: { [interactionName(survey, "responded")]: true },
      },
      undefined,
      sameVisitor ? { resolved } : undefined
    );
    if (sameVisitor && !captured) {
      if (rejectedVisitor || !sameVisitor()) {
        return;
      }
      // Rate limiting affects delivery, not the visitor's local completion.
      markSeen(survey);
    }
    if (isCompleted) {
      announce(pageEvents.sent, { surveyId: survey.id });
      this.#flags.reloadFeatureFlags();
    }
  }
  #unfinished(
    survey: Survey,
    progress: Progress | undefined,
    language?: string
  ) {
    const submission: Submission = {
      answers: progress?.responses,
      language: (progress ? progress.surveyLanguage : language) ?? undefined,
      snapshots: progress?.questionSnapshots,
      submissionId: progress?.surveySubmissionId,
    };
    return {
      ...nameSurvey(survey, this.#replayUrl),
      ...describeAnswers(survey, submission, {
        $survey_partially_completed: hasAnswer(progress?.responses),
      }),
    };
  }
  dismissed(
    survey: Survey,
    language: string | undefined,
    sameVisitor?: SurveyVisitor
  ) {
    const described = this.#unfinished(
      survey,
      this.#progress.read(survey),
      language
    );
    this.#progress.clear(survey);
    markSeen(survey);
    this.#host.capture(
      surveyEvents.dismissed,
      {
        ...described,
        $set: { [interactionName(survey, "dismissed")]: true },
      },
      undefined,
      sameVisitor ? { resolved: sameVisitor } : undefined
    );
    announce(pageEvents.closed, { surveyId: survey.id });
  }
  /** Report surveys that the visitor started and leaves behind. */
  abandoned(surveys: readonly Survey[]) {
    for (const survey of surveys) {
      if (!this.#host.capturing) {
        return;
      }
      const progress = this.#progress.read(survey);
      if (progress?.surveySubmissionId && claimAbandoned(survey)) {
        this.#host.capture(
          "survey abandoned",
          this.#unfinished(survey, progress),
          {
            send_instantly: true,
            transport: "sendBeacon",
          },
          progress.sameVisitor ? { resolved: progress.sameVisitor } : undefined
        );
      }
    }
  }
}
