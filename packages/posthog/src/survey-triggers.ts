import type { Host } from "./host.js";
import type { CaptureResult } from "./options.js";
import {
  actionSelectors,
  matchesAction,
  matchesNamedFilters,
} from "./survey-actions.js";
import {
  actionRules,
  cancelRules,
  eventRules,
  popupDelay,
  repeats,
} from "./survey-model.js";
import type { Survey } from "./survey-model.js";
import { surveyEvents } from "./survey-state.js";
import { numberOf, omit, recordOf, textOf, textsOf } from "./values.js";
import type { Properties } from "./values.js";

const activatedKey = "$surveys_activated";
const sessionKey = "$surveys_activated_session";
const timesKey = "$surveys_activated_timestamps";

interface Hooks {
  cancel: (id: string) => void;
  changed: () => void;
  setSelectors: (selectors: ReadonlySet<string>) => void;
}

const namesEvent = (
  rules: readonly Properties[],
  { event, properties }: CaptureResult
) => {
  const rule = rules.find(({ name }) => name === event);
  return (
    rule !== undefined && matchesNamedFilters(rule.propertyFilters, properties)
  );
};

/**
 * Remember which surveys an event or action asked for. A survey with a delay
 * stays requested on the next page of the same session.
 */
export class SurveyTriggers {
  readonly #host: Host;
  readonly #hooks: Hooks;
  #surveys: Survey[] = [];
  #recent: string[] = [];
  #stopEvents: (() => void) | undefined;
  #stopSession: (() => void) | undefined;

  constructor(host: Host, hooks: Hooks) {
    this.#host = host;
    this.#hooks = hooks;
    this.#stopEvents = host.events.on("captured", (event) =>
      this.#onEvent(event)
    );
    this.followSession();
  }
  followSession() {
    this.#stopSession?.();
    this.#stopSession = this.#host.session?.onChange((id) =>
      this.#onSession(id)
    );
  }
  /** Watch the running surveys that wait for an event or action. */
  watch(surveys: Survey[]) {
    this.#surveys = surveys;
    this.#hooks.setSelectors(actionSelectors(surveys.flatMap(actionRules)));
  }
  dispose() {
    this.#stopEvents?.();
    this.#stopSession?.();
    this.#hooks.setSelectors(new Set());
    this.#surveys = [];
  }
  reset() {
    this.#recent = [];
    if (this.#saved.length > 0) {
      this.#host.persistence.register({ [activatedKey]: [] });
    }
    this.#host.persistence.unregister(sessionKey, timesKey);
    this.#hooks.changed();
  }

  get #saved() {
    return textsOf(this.#host.persistence.get(activatedKey));
  }
  get #sessionId() {
    return this.#host.session?.check(true).sessionId;
  }
  get #current() {
    // Reading the session would start one, so look for a saved one first.
    const saved = this.#host.persistence.get(sessionKey);
    return saved && saved === this.#sessionId ? this.#saved : [];
  }
  get #times() {
    return recordOf(this.#host.persistence.get(timesKey));
  }
  get activated() {
    return new Set([...this.#current, ...this.#recent]);
  }
  /** When the event that asked for a delayed survey happened. */
  activatedAt(id: string) {
    return this.#current.includes(id) ? numberOf(this.#times[id]) : undefined;
  }

  #onEvent(event: CaptureResult) {
    const id = textOf(event.properties.$survey_id);
    if (id && this.activated.has(id)) {
      const effect = this.#effectOf(event, id);
      if (effect === "consume") {
        this.#remove([id]);
        return;
      }
      if (effect === "keep") {
        this.#save(id);
        this.#forgetTimes([id]);
        return;
      }
    }
    const matching = (rulesOf: (survey: Survey) => Properties[]) =>
      this.#surveys
        .filter((survey) => namesEvent(rulesOf(survey), event))
        .map((survey) => survey.id);
    const cancelled = matching(cancelRules);
    if (cancelled.length > 0) {
      this.#remove(cancelled);
      for (const item of cancelled) {
        this.#hooks.cancel(item);
      }
    }
    this.#activate(matching(eventRules));
    this.#activate(
      this.#surveys
        .filter((survey) =>
          actionRules(survey).some((action) => matchesAction(action, event))
        )
        .map((survey) => survey.id)
    );
  }
  /** Decide what a survey's own event does to the request that showed it. */
  #effectOf({ event, properties }: CaptureResult, id: string) {
    const isUnfinished =
      event === surveyEvents.sent && properties.$survey_completed === false;
    const survey = this.#surveys.find((item) => item.id === id);
    const isShown = event === surveyEvents.shown;
    if (isUnfinished) {
      return "none";
    }
    if (!survey || repeats(survey)) {
      return isShown ? "consume" : "none";
    }
    if (isShown) {
      return "keep";
    }
    return event === surveyEvents.sent || event === surveyEvents.dismissed
      ? "consume"
      : "none";
  }

  #activate(ids: readonly string[]) {
    if (ids.length === 0) {
      return;
    }
    const inSession = Boolean(this.#sessionId);
    for (const id of ids) {
      const survey = this.#surveys.find((item) => item.id === id);
      if (!inSession || !survey || popupDelay(survey) <= 0) {
        this.#recent = [...new Set([...this.#recent, id])];
      } else if (this.#save(id)) {
        const times = { ...this.#times, [id]: Date.now() };
        this.#host.persistence.register({ [timesKey]: times });
      }
    }
    this.#hooks.changed();
  }
  #save(id: string) {
    this.#recent = this.#recent.filter((item) => item !== id);
    const saved = this.#current;
    if (saved.includes(id)) {
      return false;
    }
    this.#host.persistence.register({
      [activatedKey]: [...saved, id],
      [sessionKey]: this.#sessionId,
    });
    return true;
  }
  #remove(ids: readonly string[]) {
    this.#recent = this.#recent.filter((id) => !ids.includes(id));
    const saved = this.#saved;
    const kept = saved.filter((id) => !ids.includes(id));
    if (kept.length !== saved.length) {
      this.#host.persistence.register({ [activatedKey]: kept });
      if (kept.length === 0) {
        this.#host.persistence.unregister(sessionKey);
      }
    }
    this.#forgetTimes(ids);
    this.#hooks.changed();
  }
  #forgetTimes(ids: readonly string[]) {
    const times = this.#times;
    if (!ids.some((id) => id in times)) {
      return;
    }
    const kept = omit(times, ids);
    if (Object.keys(kept).length > 0) {
      this.#host.persistence.register({ [timesKey]: kept });
    } else {
      this.#host.persistence.unregister(timesKey);
    }
  }
  #onSession(id: string) {
    const previous = this.#host.persistence.get(sessionKey);
    if (!previous || previous === id) {
      return;
    }
    const saved = this.#saved;
    const delayed = saved.filter((item) => item in this.#times);
    if (saved.length > 0) {
      this.#host.persistence.register({ [activatedKey]: [] });
    }
    for (const item of delayed) {
      this.#hooks.cancel(item);
    }
    this.#host.persistence.unregister(sessionKey, timesKey);
    if (saved.length > 0) {
      this.#hooks.changed();
    }
  }
}
