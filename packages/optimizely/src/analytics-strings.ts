import { isSingleExperiment } from "./project.js";
import type { Audience, Condition } from "./project.js";
import type { Runtime } from "./runtime.js";

/** A decision in the words that analytics tools receive. */
export interface Choice {
  audienceIds?: Condition | undefined;
  experiment: { id: string; name: string };
  isHoldback: boolean;
  layer: { id: string; name: string };
  policy: string;
  variation: { id: string; name: string };
  version?: number | undefined;
}
export interface StringOptions {
  campaignId: string;
  maxLength?: number;
  shouldCleanString?: boolean;
}
type Part = "experiment" | "layer" | "variation";

const clean = (text: string) => text.replaceAll(/(?:[^\w.~!*()']|_)+/gu, "_");
const operators = new Set(["and", "or", "not"]);
/** Unnamed experiments of old campaigns take the names of their audiences. */
const nameOfExperiment = ({ catalog }: Runtime, ids: Condition = null) => {
  const list = Array.isArray(ids) ? ids : [];
  if (!list.length) {
    return "everyone_else";
  }
  if (operators.has(String(list[0]))) {
    return "Exp";
  }
  return list
    .map((id) => catalog.audiences[String(id)])
    .filter((audience): audience is Audience => audience !== undefined)
    .map(({ id, name }) => clean(name || id))
    .join(",");
};
const partsOf = (runtime: Runtime, choice: Choice, shouldClean: boolean) => {
  const { audienceIds, experiment, layer, variation, version } = choice;
  const nameOf = ({ name }: { name: string }) =>
    shouldClean ? clean(name) : name;
  const own = nameOf(experiment);
  const isOld = !version || version === 1;
  const names = {
    experiment: own || !isOld ? own : nameOfExperiment(runtime, audienceIds),
    layer: nameOf(layer),
    variation: nameOf(variation),
  };
  const ids = {
    experiment: `(${clean(experiment.id)})`,
    layer: `(${clean(layer.id)})`,
    variation: `(${clean(variation.id)})`,
  };
  return { ids, names };
};

const joinShort = (name: string, id: string, maxLength: number) => {
  const space = Math.max(0, maxLength - id.length);
  if (!name || !space) {
    return id;
  }
  return name.length > space ? name.slice(0, space) + id : `${name} ${id}`;
};
export const decisionObject = (
  runtime: Runtime,
  choice: Choice,
  { maxLength = 255, shouldCleanString = false }: StringOptions
) => {
  const { ids, names } = partsOf(runtime, choice, shouldCleanString);
  const text = (part: Part) => joinShort(names[part], ids[part], maxLength);
  const common = {
    experiment: text("experiment"),
    variation: text("variation"),
  };
  return isSingleExperiment(choice.policy)
    ? common
    : { ...common, campaign: text("layer"), holdback: choice.isHoldback };
};

const tooSmall = (names: string) =>
  new Error(`The analytics string size is too low to send the ${names} IDs.`);
const lengthOf = (texts: string[]) => texts.join("").length;
/** Share the space from the last name to the first, by the parts still open. */
const share = (names: string[], space: number) => {
  let rest = space;
  let open = names.length;
  const short: string[] = [];
  for (const name of names.toReversed()) {
    const size = Math.min(name.length, Math.floor(rest / open));
    rest -= size;
    open -= 1;
    short.unshift(name.slice(0, size));
  }
  return short;
};
const currentForm = (
  runtime: Runtime,
  choice: Choice,
  limit: number,
  shouldClean: boolean
) => {
  const single = isSingleExperiment(choice.policy);
  if (single && choice.isHoldback) {
    return;
  }
  const { ids, names } = partsOf(runtime, choice, shouldClean);
  const parts: Part[] = single
    ? ["experiment", "variation"]
    : ["layer", "experiment", "variation"];
  const suffix = choice.isHoldback ? ["holdback"] : [];
  const fixed =
    lengthOf(parts.map((part) => ids[part])) +
    lengthOf(suffix) +
    parts.length -
    1 +
    suffix.length;
  if (fixed > limit) {
    throw tooSmall("entity");
  }
  const short = share(
    parts.map((part) => names[part]),
    limit - fixed
  );
  return [
    ...parts.map((part, index) => `${short[index]}${ids[part]}`),
    ...suffix,
  ].join(":");
};
const oldForm = (
  runtime: Runtime,
  choice: Choice,
  limit: number,
  shouldClean: boolean
) => {
  const { ids, names } = partsOf(runtime, choice, shouldClean);
  const suffix = choice.isHoldback ? "holdback" : "treatment";
  const fixed = lengthOf(Object.values(ids)) + 3 + suffix.length;
  if (fixed > limit) {
    throw tooSmall("campaign, experiment, and variation");
  }
  // The space of the campaign name counts even when the text leaves it out.
  const [layer, experiment, variation] = share(
    [names.layer, names.experiment, names.variation],
    limit - fixed
  );
  return [
    ...(isSingleExperiment(choice.policy) ? [] : [`${layer}${ids.layer}`]),
    `${experiment}${ids.experiment}`,
    `${variation}${ids.variation}`,
    suffix,
  ].join(":");
};
export const decisionString = (
  runtime: Runtime,
  choice: Choice,
  { maxLength = 255, shouldCleanString = false }: StringOptions
) =>
  (choice.version === 2 ? currentForm : oldForm)(
    runtime,
    choice,
    maxLength,
    shouldCleanString
  );
