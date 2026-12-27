import type { FeatureFlags } from "./flags.js";
import type { Host } from "./host.js";
import { currentDeviceType } from "./page-properties.js";
import { matchesOperator } from "./property-match.js";
import { isRunning, repeats, waitsForTrigger } from "./survey-model.js";
import type { Survey } from "./survey-model.js";
import type { ProgressStore } from "./survey-progress.js";
import { lastShown, wasSeen } from "./survey-state.js";
import { listOf, numberOf, recordOf, textOf } from "./values.js";
import type { Value } from "./values.js";

const day = 86_400_000;
const shownTypes = new Set(["api", "popover", "widget"]);
export const canShowType = ({ type }: Survey) => shownTypes.has(type);

export interface Eligibility {
  eligible: boolean;
  reason: string | undefined;
}
const refuse = (reason: string): Eligibility => ({ eligible: false, reason });

/** Whether the page's address satisfies the survey's own rule. */
export const matchesPage = (
  { conditions }: Survey,
  { config, log }: Pick<Host, "config" | "log">
) => {
  if (!conditions.url) {
    return true;
  }
  let { href } = location;
  try {
    href = config.get_current_url?.(href) || href;
  } catch (error) {
    log.error("The get_current_url function failed", String(error));
  }
  const operator = textOf(conditions.urlMatchType) ?? "icontains";
  return matchesOperator(operator, conditions.url, href);
};
const matchesDevice = ({ conditions }: Survey) => {
  const types = listOf(conditions.deviceTypes);
  const operator = textOf(conditions.deviceTypesMatchType) ?? "icontains";
  return (
    types.length === 0 || matchesOperator(operator, types, currentDeviceType())
  );
};
const matchesElement = ({ conditions }: Survey) => {
  const selector = textOf(conditions.selector);
  try {
    return !selector || document.querySelector(selector) !== null;
  } catch {
    // The account stored a selector that this browser cannot read.
    return false;
  }
};
const hasWaited = ({ conditions }: Survey) => {
  const days = numberOf(conditions.seenSurveyWaitPeriodInDays);
  const last = lastShown();
  return (
    !days ||
    !last ||
    Math.ceil(Math.abs(Date.now() - last.getTime()) / day) > days
  );
};

/** Check every condition that decides whether a visitor may see a survey. */
export class SurveyRules {
  readonly #host: Host;
  readonly #flags: FeatureFlags;
  readonly #progress: ProgressStore;
  readonly #activated: () => ReadonlySet<string>;
  #warned = false;

  constructor(
    host: Host,
    flags: FeatureFlags,
    progress: ProgressStore,
    activated: () => ReadonlySet<string>
  ) {
    this.#host = host;
    this.#flags = flags;
    this.#progress = progress;
    this.#activated = activated;
  }

  #hasFlag(key: Value, variant?: string) {
    const name = textOf(key);
    if (!name) {
      return true;
    }
    const lookup = { send_event: false };
    const isOn =
      this.#flags.isFeatureEnabled(name, lookup) === true &&
      (!variant ||
        variant === "any" ||
        this.#flags.getFeatureFlag(name, lookup) === variant);
    if (!isOn) {
      this.#explain(name);
    }
    return isOn;
  }
  #explain(name: string) {
    if (this.#warned || !this.#host.config.advanced_disable_feature_flags) {
      return;
    }
    this.#warned = true;
    this.#host.log.warn(
      `Surveys that need the flag "${name}" cannot show while advanced_disable_feature_flags is on. Use advanced_only_evaluate_survey_feature_flags instead.`
    );
  }
  /** A survey that repeats, or that the visitor started, may show again. */
  #mayShowAgain(survey: Survey) {
    return repeats(survey) || this.#progress.isStarted(survey);
  }
  #checkInternalFlag(survey: Survey) {
    const { internal_targeting_flag_key: key } = survey.raw;
    if (!key || this.#mayShowAgain(survey)) {
      return;
    }
    const recurs =
      survey.schedule === "recurring" || (survey.iteration ?? 0) > 0;
    if (recurs && !this.#flags.hasLoadedFlags) {
      return "Feature flags have not loaded yet; deferring internal targeting flag check";
    }
    return this.#hasFlag(key)
      ? undefined
      : "Survey internal targeting flag is not enabled and survey cannot activate repeatedly and survey is not in progress";
  }

  check(survey: Survey): Eligibility {
    const { conditions, raw, type } = survey;
    if (!isRunning(survey)) {
      return refuse(
        `Survey is not running. It was completed on ${String(raw.end_date)}`
      );
    }
    if (!canShowType(survey)) {
      return refuse(
        `Surveys of type ${type} are never eligible to be shown in the app`
      );
    }
    if (!repeats(survey) && this.#progress.finished(survey)) {
      return refuse(
        "Survey has already been seen and it can't be activated again"
      );
    }
    const variant = textOf(conditions.linkedFlagVariant);
    if (!this.#hasFlag(raw.linked_flag_key, variant)) {
      return refuse(
        variant
          ? `Survey linked feature flag is not enabled for variant ${variant}`
          : "Survey linked feature flag is not enabled"
      );
    }
    if (!this.#hasFlag(raw.targeting_flag_key)) {
      return refuse("Survey targeting feature flag is not enabled");
    }
    const problem = this.#checkInternalFlag(survey);
    if (problem) {
      return refuse(problem);
    }
    if (!hasWaited(survey)) {
      return refuse("Survey wait period has not passed");
    }
    return wasSeen(survey) && !this.#mayShowAgain(survey)
      ? refuse("Survey has already been seen and it can't be activated again")
      : { eligible: true, reason: undefined };
  }
  #isTriggered(survey: Survey) {
    return !waitsForTrigger(survey) || this.#activated().has(survey.id);
  }
  /** Check whether a call may show this survey now. */
  checkCall(survey: Survey): Eligibility {
    const result = this.check(survey);
    return result.eligible && !this.#isTriggered(survey)
      ? refuse("Survey event/action trigger has not been fired yet")
      : result;
  }
  /** Whether the survey should show by itself on this page. */
  matches(survey: Survey) {
    return (
      this.check(survey).eligible &&
      matchesPage(survey, this.#host) &&
      matchesDevice(survey) &&
      matchesElement(survey) &&
      this.#isTriggered(survey) &&
      listOf(survey.raw.feature_flag_keys)
        .map(recordOf)
        .every(({ key, value }) => !key || !value || this.#hasFlag(value))
    );
  }
}
