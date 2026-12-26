import { flagState } from "./flag-records.js";
import type { FlagRecord, FlagValue } from "./flag-records.js";
import { isUuid } from "./identifiers.js";
import { isText, recordOf, textOf } from "./values.js";
import type { Properties } from "./values.js";

/** Rules that can explain each reason. Other combinations are not reported. */
const rulesFor = new Map(
  Object.entries({
    experiment_paused: ["experiment"],
    experiment_split: ["experiment"],
    holdout: ["experiment"],
    rollout_miss: ["percentage_rollout", "experiment"],
    targeting_match: ["targeted_release", "percentage_rollout"],
  })
);
const ruleNames = [
  "$feature_flag_config_version",
  "$feature_flag_reason_code",
  "$feature_flag_rule_id",
  "$feature_flag_rule_type",
  "$feature_flag_variant_key",
];
const relatedNames = [
  ...ruleNames,
  "$feature_flag_reason",
  "$feature_flag_forced_variant",
  "$feature_flag_experiment_id",
];
const exposureOmitted = [
  "$feature_flag_config_version",
  "$feature_flag_reason_code",
  "$feature_flag_rule_type",
  "$experiment_exposure_source",
  "$feature_flag_experiment_id",
  "$feature_flag_forced_variant",
];
const evaluationNames = [
  "$feature_flag_id",
  "$feature_flag_version",
  "$feature_flag_request_id",
  "$feature_flag_evaluated_at",
];
export const exposureEvent = "$experiment_exposure";

export interface FlagEvent {
  event: string;
  properties: Properties;
  omit: readonly string[];
  keep: readonly string[];
}
export interface FlagUse {
  calledKey: string;
  exposureKey?: string;
  describe: (base: Properties) => { called: FlagEvent; exposure?: FlagEvent };
}

interface Rule {
  code: string | undefined;
  id?: string;
  type?: string;
  variant?: string;
}
const readRule = (record: FlagRecord): Rule => {
  const metadata = recordOf(record.metadata);
  const code = textOf(recordOf(record.reason).code) || undefined;
  const id = textOf(metadata.rule_id);
  const type = textOf(metadata.rule_type);
  const allowed =
    !record.failed &&
    code &&
    id &&
    isUuid(id) &&
    type &&
    rulesFor.get(code)?.includes(type);
  const split = code === "experiment_split";
  const variant = textOf(metadata.variant_key);
  if (!allowed || (split && variant === undefined)) {
    return { code };
  }
  return split && variant !== undefined
    ? { code, id, type, variant }
    : { code, id, type };
};

/** Describe a flag from the second configuration format. Older flags give undefined. */
export const describeFlagUse = (
  key: string,
  response: FlagValue | undefined,
  record: FlagRecord | undefined,
  groups: Properties
): FlagUse | undefined => {
  if (
    !record ||
    !("value" in record) ||
    recordOf(record.metadata).config_version !== 2 ||
    (record.failed
      ? response !== undefined
      : flagState(record.value) !== response)
  ) {
    return;
  }
  const { code, id, type, variant } = readRule(record);
  const members = Object.entries(groups).toSorted(([first], [second]) =>
    first < second ? -1 : 1
  );
  const details: Properties = { $feature_flag_config_version: 2 };
  if (code) {
    details.$feature_flag_reason_code = code;
  }
  if (id) {
    details.$feature_flag_rule_id = id;
    details.$feature_flag_rule_type = type;
  }
  if (variant !== undefined) {
    details.$feature_flag_variant_key = variant;
  }
  const calledKey = JSON.stringify([
    response,
    members,
    2,
    code ?? null,
    id ?? null,
    type ?? null,
    variant ?? null,
  ]);
  const describe = (base: Properties) => {
    const { $feature_flag_reason: _, ...rest } = base;
    const properties: Properties = { ...rest, ...details };
    const called: FlagEvent = {
      event: "$feature_flag_called",
      keep: ruleNames,
      omit: relatedNames.filter((name) => !(name in properties)),
      properties,
    };
    if (!isText(variant)) {
      return { called };
    }
    const evaluation = Object.fromEntries(
      evaluationNames
        .filter((name) => properties[name] !== undefined)
        .map((name) => [name, properties[name]])
    );
    const exposure: FlagEvent = {
      event: exposureEvent,
      keep: [],
      omit: exposureOmitted,
      properties: {
        ...evaluation,
        $feature_flag: key,
        $feature_flag_response: response,
        $feature_flag_rule_id: id,
        $feature_flag_variant_key: variant,
        locally_evaluated: false,
      },
    };
    return { called, exposure };
  };
  return isText(variant)
    ? {
        calledKey,
        describe,
        exposureKey: JSON.stringify([exposureEvent, members, 2, id, variant]),
      }
    : { calledKey, describe };
};
