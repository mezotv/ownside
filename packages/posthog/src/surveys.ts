import type { Autocapture } from "./autocapture.js";
import type { FeatureFlags } from "./flags.js";
import { watchAddress } from "./history.js";
import type { Feature, Host } from "./host.js";
import type { DisplayOptions, SurveyDisplay } from "./survey-display.js";
import { SurveyRules, canShowType } from "./survey-eligibility.js";
import type { Eligibility } from "./survey-eligibility.js";
import { SurveyList, notLoaded } from "./survey-list.js";
import type { SurveyContext, SurveyListener } from "./survey-list.js";
import {
  isRunning,
  popupDelay,
  readSurvey,
  waitsForTrigger,
  withAppearance,
} from "./survey-model.js";
import type { Survey } from "./survey-model.js";
import { ProgressStore } from "./survey-progress.js";
import { SurveyReport, pageEvents } from "./survey-report.js";
import type { SurveyVisitor } from "./survey-report.js";
import {
  forgetSurveys,
  markSeen,
  markShown,
  surveyEvents,
} from "./survey-state.js";
import { SurveyTriggers } from "./survey-triggers.js";
import { isMissing, isText } from "./values.js";
import type { Properties } from "./values.js";

export interface SurveyVisibility {
  disabledReason: string | undefined;
  visible: boolean;
}
interface PendingDisplay {
  id: string;
  address?: string;
  timer?: ReturnType<typeof setTimeout>;
}
interface MatchListener {
  isActive: boolean;
  last?: string;
  revision: number;
  use: SurveyListener;
}

const notFound: Eligibility = { eligible: false, reason: "Survey not found" };
const matchEvents = new Set<string>([
  "$pageview",
  ...Object.values(surveyEvents),
]);
const visibilityOf = ({ eligible, reason }: Eligibility): SurveyVisibility => ({
  disabledReason: reason,
  visible: eligible,
});

/** Show the project's surveys and send the visitors' answers. */
export class Surveys implements Feature {
  readonly #host: Host;
  readonly #flags: FeatureFlags;
  readonly #autocapture: Autocapture;
  readonly #progress: ProgressStore;
  readonly #report: SurveyReport;
  readonly #rules: SurveyRules;
  readonly #list: SurveyList;
  #stopPendingRoutes: (() => void) | undefined;
  #display: SurveyDisplay | undefined;
  #triggers: SurveyTriggers | undefined;
  #loading: PromiseWithResolvers<void> | undefined;
  readonly #pendingDisplays = new Set<PendingDisplay>();
  #generation = 0;
  #isEnabled: boolean | undefined;
  #loadError: string | undefined;
  #loadListeners: SurveyListener[] = [];
  #matchListeners: MatchListener[] = [];
  #stopWatching: (() => void) | undefined;

  constructor(host: Host, flags: FeatureFlags, autocapture: Autocapture) {
    this.#host = host;
    this.#flags = flags;
    this.#autocapture = autocapture;
    this.#progress = new ProgressStore(host);
    this.#report = new SurveyReport(host, flags, this.#progress);
    this.#rules = new SurveyRules(
      host,
      flags,
      this.#progress,
      () => this.#triggers?.activated ?? new Set()
    );
    this.#list = new SurveyList(host, {
      loaded: (surveys) => this.#watch(surveys),
      settled: (context) => this.#notifyMatches(context),
    });
  }

  get beforeFlags() {
    return this.#loading?.promise;
  }
  start() {
    this.#loadIfEnabled();
  }
  onOptions() {
    if (this.#host.config.disable_surveys || !this.#host.capturing) {
      this.#cancelLoad();
      return;
    }
    this.#loadIfEnabled();
  }
  onSettings(settings: Properties | undefined) {
    if (this.#host.config.disable_surveys) {
      return;
    }
    if (!settings) {
      const error = "Remote config unavailable. Not loading surveys.";
      this.#host.log.warn(error);
      this.#failed(error);
      return;
    }
    const { surveys } = settings;
    if (isMissing(surveys)) {
      return;
    }
    this.#isEnabled =
      surveys === true || (Array.isArray(surveys) && surveys.length > 0);
    this.#loadIfEnabled();
  }
  onSessionReplaced() {
    this.#triggers?.followSession();
  }
  onReset() {
    this.#cancelDisplays();
    this.#progress.forget();
    this.#triggers?.reset();
    forgetSurveys();
    this.#notifyMatches();
  }
  onUnload() {
    if (this.#display) {
      this.#report.abandoned(this.#list.surveys);
    }
  }
  discard() {
    this.#cancelLoad();
    this.#list.discard();
  }
  /** An open survey would store its answers. */
  onRefused() {
    this.#cancelLoad();
    this.#triggers?.dispose();
    this.#display?.dispose();
    this.#triggers = undefined;
    this.#display = undefined;
  }
  dispose() {
    this.onRefused();
    this.#stopWatching?.();
    for (const listener of this.#matchListeners) {
      listener.isActive = false;
    }
    this.#matchListeners = [];
    this.#loadListeners = [];
  }

  #cancelLoad() {
    if (!this.#display) {
      this.#triggers?.dispose();
      this.#triggers = undefined;
    }
    this.#generation += 1;
    this.#cancelDisplays();
    this.#loading?.resolve();
    this.#loading = undefined;
  }
  #failed(error: string) {
    this.#loadError = error;
    const context = { error, isLoaded: false };
    this.#notifyMatches(context);
    for (const use of this.#loadListeners) {
      this.#list.run(use, [], context);
    }
  }
  #loadIfEnabled() {
    const { config, consent } = this.#host;
    const isForced = config.advanced_enable_surveys === true;
    if (
      this.#display ||
      this.#loading ||
      !this.#host.capturing ||
      config.disable_surveys ||
      (config.cookieless_mode && consent.optedOut) ||
      (this.#isEnabled === undefined && !isForced)
    ) {
      return;
    }
    this.#loadError = undefined;
    this.#loading = Promise.withResolvers();
    // Match events against cached rules immediately, without retaining event payloads.
    this.#triggers = new SurveyTriggers(this.#host, {
      cancel: (id) => this.#display?.cancel(id),
      changed: () => {
        if (this.#display) {
          this.#notifyMatches();
        }
      },
      setSelectors: (selectors) =>
        this.#autocapture.setSelectors("surveys", selectors),
    });
    if (this.#list.isKnown) {
      this.#watch(this.#list.surveys);
    }
    void this.#loadUi(this.#generation);
  }
  async #loadUi(generation: number) {
    try {
      const { SurveyDisplay } = await import("./survey-display.js");
      if (generation !== this.#generation) {
        return;
      }
      const { config: current, consent: currentConsent } = this.#host;
      if (
        this.#host.signal.aborted ||
        current.disable_surveys ||
        (current.cookieless_mode && currentConsent.optedOut)
      ) {
        return;
      }
      const display = new SurveyDisplay(
        this.#host,
        this.#flags,
        {
          host: this.#host,
          progress: this.#progress,
          report: this.#report,
        },
        this.#rules,
        {
          activatedAt: (id) => this.#triggers?.activatedAt(id),
          load: (use, force) =>
            this.#list.get((raw) => use(this.#read(raw)), force),
        }
      );
      this.#display = display;
      if (
        (this.#isEnabled || current.advanced_enable_surveys === true) &&
        !current.disable_surveys_automatic_display
      ) {
        display.start();
      }
      this.#watchMatches();
      this.#notifyMatches();
      this.#notifyLoaded();
    } catch (error) {
      if (generation !== this.#generation) {
        return;
      }
      this.#triggers?.dispose();
      this.#triggers = undefined;
      this.#display?.dispose();
      this.#display = undefined;
      this.#host.log.error("Could not load surveys.", String(error));
      this.#failed("Could not load surveys.");
    } finally {
      if (generation === this.#generation) {
        this.#loading?.resolve();
        this.#loading = undefined;
      }
    }
  }
  #watch(surveys: readonly Survey[]) {
    this.#triggers?.watch(
      surveys.filter((survey) => isRunning(survey) && waitsForTrigger(survey))
    );
  }
  /** Use the checked copy when the records are the stored ones. */
  #read(raw: Properties[]) {
    const { surveys } = this.#list;
    return raw.length === surveys.length &&
      raw.every((item, index) => item === surveys[index]?.raw)
      ? surveys
      : raw.map(readSurvey);
  }

  getSurveys(use: SurveyListener, force = false) {
    this.#list.get(use, force);
  }
  onSurveysLoaded(use: SurveyListener) {
    this.#loadListeners = [...this.#loadListeners, use];
    if (this.#display) {
      this.#notifyLoaded();
    } else if (this.#loadError) {
      this.#list.run(use, [], { error: this.#loadError, isLoaded: false });
    }
    return () => {
      this.#loadListeners = this.#loadListeners.filter((item) => item !== use);
    };
  }
  #notifyLoaded() {
    for (const use of this.#loadListeners) {
      this.#list.get((surveys, context) =>
        this.#list.run(use, surveys, context)
      );
    }
  }

  async #whenReady() {
    const generation = this.#generation;
    await this.#loading?.promise;
    return (
      generation === this.#generation &&
      Boolean(this.#display) &&
      this.#host.capturing
    );
  }
  async #deferMatching(use: SurveyListener, force: boolean) {
    if (await this.#whenReady()) {
      this.getActiveMatchingSurveys(use, force);
    } else {
      this.#list.run(use, [], { error: notLoaded, isLoaded: false });
    }
  }
  getActiveMatchingSurveys(use: SurveyListener, force = false) {
    if (!this.#display && this.#loading) {
      void this.#deferMatching(use, force);
      return;
    }
    if (!this.#display) {
      this.#host.log.warn("Surveys are not loaded yet.");
      return;
    }
    this.#list.get((raw) => {
      const matching = this.#read(raw)
        .filter((survey) => this.#rules.matches(survey))
        .map((survey) => survey.raw);
      use(matching);
    }, force);
  }
  /** Follow which surveys match, until the returned function is called. */
  onActiveMatchingSurveysChanged(use: SurveyListener) {
    const listener: MatchListener = { isActive: true, revision: 0, use };
    this.#matchListeners = [...this.#matchListeners, listener];
    this.#watchMatches();
    const { hasFailed, isKnown, isLoading } = this.#list;
    if (!this.#display && this.#loadError) {
      this.#notifyMatch(listener, { error: this.#loadError, isLoaded: false });
    } else if (
      this.#host.config.disable_surveys ||
      (!isKnown && hasFailed && !isLoading)
    ) {
      this.#notifyMatch(listener, { isLoaded: false });
    } else if (this.#display) {
      this.#notifyMatch(listener);
    }
    return () => {
      listener.isActive = false;
      this.#matchListeners = this.#matchListeners.filter(
        (item) => item !== listener
      );
      if (this.#matchListeners.length === 0) {
        this.#stopWatching?.();
      }
    };
  }
  #watchMatches() {
    if (
      !this.#display ||
      this.#matchListeners.length === 0 ||
      this.#stopWatching
    ) {
      return;
    }
    const changed = () => this.#notifyMatches();
    const stopEvents = this.#host.events.on("captured", ({ event }) => {
      if (matchEvents.has(event)) {
        changed();
      }
    });
    window.addEventListener(pageEvents.shown, changed);
    let isReady = false;
    const stopFlags = this.#flags.onFeatureFlags(() => {
      if (isReady) {
        changed();
      }
    });
    isReady = true;
    this.#stopWatching = () => {
      stopEvents();
      stopFlags();
      window.removeEventListener(pageEvents.shown, changed);
      this.#stopWatching = undefined;
    };
  }
  #notifyMatches(context?: SurveyContext) {
    for (const listener of this.#matchListeners) {
      this.#notifyMatch(listener, context);
    }
  }
  #notifyMatch(listener: MatchListener, context?: SurveyContext) {
    if (!listener.isActive) {
      return;
    }
    listener.revision += 1;
    const { revision } = listener;
    const report = (surveys: Properties[]) => {
      if (!listener.isActive || revision !== listener.revision) {
        return;
      }
      const state = context ?? { isLoaded: true };
      const result = JSON.stringify([surveys, state]);
      if (result !== listener.last) {
        listener.last = result;
        this.#list.run(listener.use, surveys, state);
      }
    };
    if (context && !context.isLoaded) {
      report([]);
    } else {
      this.getActiveMatchingSurveys(report);
    }
  }

  /** Find a survey, and start loading when none are stored. */
  #find(given: string | Properties) {
    if (!isText(given)) {
      return readSurvey(given);
    }
    let found: Survey | undefined;
    this.#list.get((raw) => {
      found = this.#read(raw).find(({ id }) => id === given);
    });
    return found;
  }
  #checkRender(find: () => Survey | undefined): Eligibility {
    if (!this.#host.capturing) {
      return {
        eligible: false,
        reason:
          "PostHog is not capturing, so a survey response cannot be recorded",
      };
    }
    const survey = find();
    return survey ? this.#rules.checkCall(survey) : notFound;
  }
  canRenderSurvey(survey: string | Properties): SurveyVisibility {
    return this.#display
      ? visibilityOf(this.#checkRender(() => this.#find(survey)))
      : { disabledReason: notLoaded, visible: false };
  }
  async canRenderSurveyAsync(
    id: string,
    force = false
  ): Promise<SurveyVisibility> {
    if (!this.#display && !(this.#loading && (await this.#whenReady()))) {
      return { disabledReason: notLoaded, visible: false };
    }
    const { promise, resolve } = Promise.withResolvers<SurveyVisibility>();
    this.#list.get((raw) => {
      const survey = this.#read(raw).find((item) => item.id === id);
      resolve(
        visibilityOf(survey ? this.#checkRender(() => survey) : notFound)
      );
    }, force);
    return promise;
  }

  #queueDisplay(id: string, inline: boolean): PendingDisplay {
    const pending: PendingDisplay = { id };
    if (inline) {
      pending.address = location.href;
      // A route can change and return before the UI import resolves.
      this.#stopPendingRoutes ??= watchAddress(() => {
        for (const request of this.#pendingDisplays) {
          if (request.address && request.address !== location.href) {
            this.#takeDisplay(request);
          }
        }
      });
    }
    this.#pendingDisplays.add(pending);
    return pending;
  }

  #takeDisplay(pending: PendingDisplay) {
    if (!this.#pendingDisplays.delete(pending)) {
      return false;
    }
    clearTimeout(pending.timer);
    if (!this.#pendingDisplays.size) {
      this.#stopPendingRoutes?.();
      this.#stopPendingRoutes = undefined;
    }
    return !pending.address || pending.address === location.href;
  }

  #cancelDisplays(id?: string) {
    for (const pending of this.#pendingDisplays) {
      if (id === undefined || pending.id === id) {
        this.#takeDisplay(pending);
      }
    }
  }

  async #deferDisplay(
    given: string | Properties,
    inline: boolean,
    show: (sameVisitor: SurveyVisitor) => void
  ) {
    const sameVisitor = this.#progress.visitor();
    const pending = this.#queueDisplay(
      isText(given) ? given : String(given.id),
      inline
    );
    if (
      !(await this.#whenReady()) ||
      !sameVisitor() ||
      !this.#pendingDisplays.has(pending)
    ) {
      this.#takeDisplay(pending);
      return;
    }
    const render = () => {
      if (this.#takeDisplay(pending) && sameVisitor()) {
        show(sameVisitor);
      }
    };
    if (isText(given)) {
      this.#list.get(render);
    } else {
      render();
    }
  }

  /** Fill an element of the page with a survey. */
  renderSurvey(
    given: string | Properties,
    selector: string,
    properties?: Properties
  ) {
    if (this.#loading && !this.#display) {
      const survey = structuredClone(given);
      const saved = structuredClone(properties);
      void this.#deferDisplay(survey, true, (sameVisitor) =>
        this.#render(survey, selector, saved, sameVisitor)
      );
      return;
    }
    this.#render(given, selector, properties);
  }
  #prepare(find: () => Survey | undefined) {
    const { capturing, log } = this.#host;
    if (!capturing) {
      return;
    }
    if (!this.#display) {
      log.warn("Surveys are not loaded yet.");
      return;
    }
    const survey = find();
    if (!survey?.id) {
      log.warn("Survey not found");
      return;
    }
    return survey;
  }
  #render(
    given: string | Properties,
    selector: string,
    properties: Properties | undefined,
    sameVisitor?: SurveyVisitor
  ) {
    const survey = this.#prepare(() => this.#find(given));
    if (survey) {
      this.#renderInline(survey, selector, properties, sameVisitor);
    }
  }
  #renderInline(
    survey: Survey,
    selector: string,
    properties: Properties | undefined,
    sameVisitor?: SurveyVisitor
  ) {
    const { log } = this.#host;
    if (!canShowType(survey)) {
      log.warn(`Surveys of type ${survey.type} cannot show on a page.`);
      return;
    }
    const target = document.querySelector(selector);
    if (!target) {
      log.warn("Survey element not found");
      return;
    }
    const render = () =>
      this.#display?.renderInline(survey, target, properties, sameVisitor);
    const delay = popupDelay(survey);
    if (!delay) {
      render();
      return;
    }
    const pending = this.#queueDisplay(survey.id, true);
    pending.timer = setTimeout(() => {
      if (this.#takeDisplay(pending) && target.isConnected) {
        render();
      }
    }, delay * 1000);
  }
  /** Show a survey now, whether or not its conditions allow it. */
  displaySurvey(id: string, options: DisplayOptions = {}) {
    if (this.#loading && !this.#display) {
      const saved = structuredClone(options);
      void this.#deferDisplay(
        id,
        saved.displayType === "inline",
        (sameVisitor) => this.#showSurvey(id, saved, sameVisitor)
      );
      return;
    }
    this.#showSurvey(id, options);
  }
  #showSurvey(
    id: string,
    options: DisplayOptions,
    sameVisitor?: SurveyVisitor
  ) {
    const found = this.#prepare(() => this.#find(id));
    if (!found) {
      return;
    }
    const isInline = options.displayType === "inline";
    if (isInline && options.initialResponses) {
      this.#host.log.warn("initialResponses only works in a popup survey.");
    }
    if (options.ignoreConditions === false) {
      const { eligible, reason } = this.#rules.check(found);
      if (!eligible) {
        this.#host.log.warn(`Survey ${id} may not show: ${reason ?? ""}`);
        return;
      }
    }
    const survey = options.ignoreDelay
      ? withAppearance(found, { surveyPopupDelaySeconds: 0 })
      : found;
    if (isInline) {
      this.#renderInline(
        survey,
        options.selector ?? "",
        options.properties,
        sameVisitor
      );
    } else {
      this.#display?.openPopup(survey, options, false, sameVisitor);
    }
  }
  cancelPendingSurvey(id: string) {
    this.#cancelDisplays(id);
    this.#display?.cancel(id);
  }
  markSurveyAsSeen(id: string, { iteration }: { iteration?: number } = {}) {
    markSeen({ id, iteration });
    markShown();
    this.#notifyMatches();
  }
}
