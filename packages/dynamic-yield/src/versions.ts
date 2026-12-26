import type { Experiment } from "./site.js";

/** Where the version text of a stored choice keeps each part. */
export const versionParts = {
  controlShare: 9,
  decision: 8,
  group: 6,
  method: 7,
  session: 5,
  share: 8,
  time: 3,
} as const;
export const mechanisms = {
  control: "0",
  manual: "1",
  predicted: "3",
  weights: "2",
} as const;
export const attribution = {
  afterClick: "2",
  afterView: "1",
  explicit: "3",
  implicit: "0",
} as const;
const ignoredWeights = "__dontcareweight";

export interface Load {
  /** A number for this page load. */
  page: string;
  session: string;
}

export const newVersion = (
  experiment: Experiment,
  load: Load,
  { group = "1", set = "", weights = String(experiment.reweightId ?? 0) } = {}
) =>
  [
    experiment.version,
    set,
    weights,
    Date.now(),
    load.page,
    load.session,
    group,
    "0",
  ].join(":");
export const manualVersion = (experiment: Experiment, load: Load) =>
  newVersion(experiment, load, { weights: ignoredWeights });

/** Fill in the parts that an older or shortened version text leaves out. */
export const completeVersion = (
  experiment: Experiment,
  version: string | null | undefined,
  load: Load
) => {
  const parts = version ? version.split(":") : [];
  if (parts.length < 2) {
    return manualVersion(experiment, load);
  }
  const [, set, weights] = parts;
  if (parts.length < 4) {
    return newVersion(experiment, load, { set, weights });
  }
  const defaults = ["", "", "", "", load.page, load.session, "1", "0"];
  return [...parts, ...defaults.slice(parts.length)].join(":");
};

const isStickyTo = ({ stickiness }: Experiment, scope: string) =>
  String(stickiness) === scope;
const isUnexpired = (
  { calcExpirationPeriodMs }: Experiment,
  stored: string[]
) =>
  calcExpirationPeriodMs === undefined ||
  calcExpirationPeriodMs < 0 ||
  Number(stored[versionParts.time]) + calcExpirationPeriodMs >= Date.now();
const hasSameWeights = (stored: string[], current: string[]) =>
  stored[2] === current[2] ||
  stored[2] === ignoredWeights ||
  current[2] === ignoredWeights;

const isCurrent = (
  experiment: Experiment,
  stored: string[],
  current: string[],
  selection: string[] = []
) =>
  String(experiment.version) === stored[0] &&
  (isUnexpired(experiment, stored) || selection[0] === current[5]) &&
  stored.length > 1 &&
  current.length > 1 &&
  stored[1] === current[1] &&
  (!(isStickyTo(experiment, "1") || isStickyTo(experiment, "2")) ||
    stored[5] === current[5]);

/** Whether a stored choice still applies on this page. */
export const canReuse = (
  experiment: Experiment,
  storedVersion: string,
  currentVersion: string,
  selected: string
) => {
  const stored = storedVersion.split(":");
  const current = currentVersion.split(":");
  const selection = selected.split(":");
  const perPage = isStickyTo(experiment, "2");
  return (
    isCurrent(experiment, stored, current, selection) &&
    (!perPage || stored[4] === current[4]) &&
    (experiment.isIgnoreReweightInc === true ||
      perPage ||
      isStickyTo(experiment, "1") ||
      selection[0] === current[5] ||
      hasSameWeights(stored, current))
  );
};
/** Whether cleanup keeps a stored choice when a page starts. */
export const canKeep = (
  experiment: Experiment,
  storedVersion: string,
  selected: string | undefined,
  session: string
) =>
  String(experiment.version) === storedVersion.split(":")[0] &&
  (isUnexpired(experiment, storedVersion.split(":")) ||
    selected?.split(":")[0] === session);

const hasAttributionWindow = ({ attributionTtlS }: Experiment) =>
  attributionTtlS !== undefined &&
  (attributionTtlS >= 0 || attributionTtlS === -1);
export const canKeepAttribution = (
  experiment: Experiment,
  storedVersion: string,
  selected: string | undefined,
  session: string
) => {
  if (String(experiment.version) !== storedVersion.split(":")[0]) {
    return false;
  }
  if (!hasAttributionWindow(experiment)) {
    return true;
  }
  const [number = "", time = ""] = selected?.split(":") ?? [];
  const seconds = experiment.attributionTtlS ?? 0;
  return seconds === -1
    ? number === session
    : Number(time) + 1000 * seconds >= Date.now();
};

export const attributionMethod = (experiment: Experiment | undefined) => {
  if (
    experiment?.attributionMethod === undefined &&
    experiment?.isExplicitlyAttributed
  ) {
    return attribution.afterClick;
  }
  const method = String(experiment?.attributionMethod);
  return ["1", "2", "3"].includes(method) ? method : attribution.implicit;
};
/** "1" records the choice only. "0" also credits it with later goals. */
export const selectionMethod = (experiment: Experiment) =>
  hasAttributionWindow(experiment) ||
  attributionMethod(experiment) !== attribution.implicit
    ? "1"
    : "0";
export const isAttributedOnChoice = (experiment: Experiment) =>
  hasAttributionWindow(experiment) &&
  attributionMethod(experiment) === attribution.implicit;

/** Whether the visitor belongs to the control group of an experiment. */
export const isControl = (
  experiment: Experiment,
  storedVersion: string | null,
  version: string,
  draw: () => number
) => {
  const { method, share } = experiment.controlGroup ?? {};
  const percent = Number(share);
  if (method === undefined || Number.isNaN(percent)) {
    return false;
  }
  return storedVersion !== null &&
    isCurrent(experiment, storedVersion.split(":"), version.split(":"))
    ? storedVersion.split(":")[versionParts.group] === mechanisms.control
    : Math.floor(100 * draw()) < percent;
};
