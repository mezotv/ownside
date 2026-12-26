import type { Value } from "@ownside/core/values";

import type { UserAttributes } from "../attributes.js";
import type { IdList } from "../cookies.js";
import type { Privacy } from "../privacy.js";
import type { Sessions } from "../session.js";
import type { Site } from "../settings.js";
import type { Signals } from "../signals.js";
import type { SurveyLabels } from "./labels.js";
import type { Responses } from "./responses.js";

export interface SurveyHosts {
  /** Survey answers. */
  answers: string;
  images: string;
  impressions: string;
  insights: string;
  /** Surveys that run on a page of their own. */
  surveys: string;
}
/** What all surveys on a page share. */
export interface SurveyContext {
  attributes: UserAttributes;
  /** Surveys that the visitor answered. */
  done: IdList;
  hosts: SurveyHosts;
  labels: (language: string) => SurveyLabels;
  /** Surveys that the visitor minimized. */
  minimized: IdList;
  privacy: Privacy;
  responses: Responses;
  /** The last value of hj("session_event"). */
  sessionEvent: () => Value;
  sessions: Sessions;
  signal: AbortSignal;
  signals: Signals;
  site: Site;
  /** Report the attributes that Hotjar does not know yet. */
  takeAttributes: () => ReturnType<UserAttributes["unsent"]>;
  visitorId: string;
}

export const widgetClass = "_hj-widget-container";
export const surveyEvent = "hotjar-survey-event";
