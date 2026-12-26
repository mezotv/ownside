import type { Host } from "./host.js";
import { stored } from "./property-names.js";
import { readSurvey } from "./survey-model.js";
import type { Survey } from "./survey-model.js";
import { isRecord, listOf, numberOf, recordOf } from "./values.js";
import type { Properties, Value } from "./values.js";

export interface SurveyContext {
  error?: string;
  isLoaded: boolean;
}
/** Receives the surveys as PostHog stores them. */
export type SurveyListener = (
  surveys: Properties[],
  context?: SurveyContext
) => void;

export const notLoaded =
  "SDK is not enabled or survey functionality is not yet loaded";
const staleAfter = 300_000;

interface ListHooks {
  /** The project returned its surveys. */
  loaded: (surveys: Survey[]) => void;
  /** A request ended, before its listeners run. */
  settled: (context: SurveyContext) => void;
}

/** Load the project's surveys, and keep them for later pages. */
export class SurveyList {
  readonly #host: Host;
  readonly #hooks: ListHooks;
  #waiting: SurveyListener[] | undefined;
  #failedAt: number | undefined;
  #source: Value;
  #parsed: Survey[] = [];

  constructor(host: Host, hooks: ListHooks) {
    this.#host = host;
    this.#hooks = hooks;
  }

  get #saved() {
    return this.#host.persistence.get(stored.surveys);
  }
  get isKnown() {
    return Boolean(this.#saved);
  }
  get isLoading() {
    return this.#waiting !== undefined;
  }
  get hasFailed() {
    return this.#failedAt !== undefined;
  }
  /** The stored surveys, with every field checked. */
  get surveys(): Survey[] {
    const saved = this.#saved;
    if (saved !== this.#source) {
      this.#source = saved;
      this.#parsed = listOf(saved).filter(isRecord).map(readSurvey);
    }
    return this.#parsed;
  }
  get #isStale() {
    const loadedAt = numberOf(
      this.#host.persistence.get(stored.surveysLoadedAt)
    );
    const failedLately =
      this.#failedAt !== undefined && Date.now() - this.#failedAt < staleAfter;
    return (
      loadedAt !== undefined &&
      Date.now() - loadedAt > staleAfter &&
      !this.isLoading &&
      !failedLately
    );
  }

  get(use: SurveyListener, force = false) {
    if (this.#host.config.disable_surveys) {
      use([]);
      return;
    }
    const saved = this.#saved;
    if (saved && !force) {
      use(listOf(saved).filter(isRecord), { isLoaded: true });
      if (this.#isStale) {
        this.#request();
      }
      return;
    }
    if (!this.#host.capturing) {
      use([], { error: notLoaded, isLoaded: false });
      return;
    }
    this.#request(use);
  }
  #request(use?: SurveyListener) {
    const isOpen = this.#waiting !== undefined;
    this.#waiting = [...(this.#waiting ?? []), ...(use ? [use] : [])];
    if (isOpen) {
      return;
    }
    const { config, router } = this.#host;
    this.#host.send({
      callback: ({ json, statusCode }) => {
        const found = statusCode === 200 && json ? recordOf(json) : undefined;
        this.#finish(found, statusCode);
      },
      callbackOnDrop: true,
      method: "GET",
      stamp: "query",
      timeout: config.surveys_request_timeout_ms,
      url: router.url("api", `/api/surveys/?token=${config.token}`),
    });
  }
  #finish(found: Properties | undefined, statusCode: number) {
    const waiting = this.#waiting ?? [];
    this.#waiting = undefined;
    const surveys = listOf(found?.surveys).filter(isRecord);
    let context: SurveyContext = { isLoaded: true };
    if (found) {
      this.#failedAt = undefined;
      this.#host.persistence.register({
        [stored.surveys]: surveys,
        [stored.surveysLoadedAt]: Date.now(),
      });
      this.#hooks.loaded(this.surveys);
    } else {
      this.#failedAt = Date.now();
      const error = `Surveys API could not be loaded, status: ${statusCode}`;
      this.#host.log.warn(error);
      context = { error, isLoaded: false };
    }
    this.#hooks.settled(context);
    for (const use of waiting) {
      this.run(use, surveys, context);
    }
  }
  /** Keep an error in the page's own function away from the other listeners. */
  run(use: SurveyListener, surveys: Properties[], context?: SurveyContext) {
    try {
      use(surveys, context);
    } catch (error) {
      this.#host.log.error("A survey function failed", String(error));
    }
  }
  /** Forget an open request that will not end. */
  discard() {
    this.#waiting = undefined;
  }
}
