import { fieldsOf, isNumber } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { isSkippedVariation } from "./experiments.js";
import type { Choice, Experiments } from "./experiments.js";
import { readMarkup } from "./render.js";
import type { Reports } from "./reports.js";
import type { Rules } from "./rules.js";
import type { Runtime } from "./runtime.js";
import type { ExperimentVariation, Identifier } from "./site.js";

export interface ChoiceOptions {
  /** Accepted for old pages. Dynamic Yield ignores it as well. */
  expDefault?: Value;
  /** Draw again, even when the visitor already has a variation. */
  isForceCalculation?: boolean;
  /** Names a set of variations that the page supplies. */
  variationSetId?: string;
}
/** A variation that the page supplies. */
export interface PageVariation {
  id: Value;
  name?: string;
  weight?: number;
}
/** What many public functions answer: 1 for success and 0 for a failure. */
export interface Answer extends Fields {
  code: 0 | 1;
  msg?: string;
}

const isFilled = (value: string | undefined): value is string =>
  value !== undefined && value !== "";
const describeWork = (hasScript: boolean, hasHtml: boolean) => {
  if (hasScript) {
    return hasHtml ? "javascript and html insertion" : "javascript";
  }
  return hasHtml ? "html insertion" : "nothing";
};

const forced = (options?: ChoiceOptions): ChoiceOptions => ({
  ...options,
  isForceCalculation: true,
});

/** Experiments that the page itself runs through `DYO`. */
export const createChoices = (
  runtime: Runtime,
  {
    experiments,
    findCampaign,
    reports,
    rules,
    whenReady,
  }: {
    experiments: Experiments;
    findCampaign: (name: Identifier) => string;
    reports: Reports;
    rules: Rules;
    whenReady: (task: () => void) => void;
  }
) => {
  const { data, hooks, signal } = runtime;
  const known = data.oexps ?? {};
  const shownName = (name: Identifier) =>
    isNumber(name) ? name : (experiments.idOf(name) ?? "null");

  /**
   * Count chosen variations as seen, for experiments that ask for it. Dynamic Yield
   * loses the report when the page gives a name instead of a number, and the
   * variation then counts as reported.
   */
  const report = (name: Identifier, id: string, choices: Choice[]) => {
    if (!known[id]?.isVarRimpOnGet || !choices.length) {
      return;
    }
    if (!isNumber(name)) {
      experiments.markReported("experiment", Number(id));
      for (const choice of choices) {
        experiments.markReported("variation", choice.id);
      }
      return;
    }
    const seen = {
      attributionProps: experiments.attributionProps(id),
      expId: Number(id),
      type: "ri",
      variationIds: choices.map((choice) => choice.id),
      versionDataStr: experiments.versionOf(id),
    };
    reports.seen(seen);
  };
  const missing = (name: Identifier): Answer => ({
    code: 0,
    exp: name,
    msg: `experiment ${shownName(name)} is not defined`,
  });

  const execute = (name: Identifier, variation: Identifier): Answer => {
    const id = experiments.idOf(name);
    if (id === undefined) {
      return { ...missing(name), variation };
    }
    const variationId = isNumber(variation)
      ? variation
      : experiments.variationIdOf(id, variation);
    if (variationId === undefined) {
      return {
        code: 0,
        exp: name,
        msg: "Variation is not defined",
        variation,
      };
    }
    const found = known[id]?.variations.find((item) => item.id === variationId);
    const { html, htmlPos, script } = found ?? {};
    const hasScript = isFilled(script);
    if (hasScript) {
      try {
        hooks.onCampaignScript?.({
          campaignId: Number(experiments.campaignOf(id) ?? 0),
          code: script,
          experienceId: Number(id),
          variationId,
        });
      } catch (error) {
        hooks.onError?.("variation script", String(error));
      }
    }
    // The script of the page can withdraw consent.
    const place =
      !signal.aborted && isFilled(html) && isFilled(htmlPos)
        ? document.querySelector(`#${CSS.escape(htmlPos)}`)
        : null;
    if (place && html) {
      const holder = document.createElement("div");
      holder.append(readMarkup(html).content);
      place.prepend(holder);
    }
    return {
      code: 1,
      exp: name,
      msg: `executed ${describeWork(hasScript, place !== null)} for variation ${variationId} in experiment ${id}`,
      variation,
    };
  };

  const choose = (
    name: Identifier,
    count: number,
    { isForceCalculation = false }: ChoiceOptions = {}
  ) => {
    const id = experiments.idOf(name);
    if (id === undefined) {
      return [];
    }
    const choices =
      experiments.choose(id, count, { force: isForceCalculation }) ?? [];
    report(name, id, choices);
    if (known[id]?.autoExecuteAction) {
      for (const choice of choices) {
        execute(Number(id), Number(choice.id));
      }
    }
    return choices;
  };
  const chooseDynamic = (
    name: Identifier,
    variations: PageVariation[],
    count: number,
    { isForceCalculation = false, variationSetId }: ChoiceOptions = {}
  ) => {
    const id = experiments.idOf(name);
    if (id === undefined) {
      return [];
    }
    const choices =
      experiments.chooseDynamic(id, variations, count, {
        force: isForceCalculation,
        ...(variationSetId ? { setId: String(variationSetId) } : undefined),
      }) ?? [];
    report(name, id, choices);
    return choices;
  };
  /** The place of the chosen variation. 0 stands in for an unknown experiment. */
  const choosePosition = (name: Identifier, options?: ChoiceOptions) => {
    const [first] = choose(name, 1, options);
    const position =
      experiments
        .find(name)
        ?.variations.findIndex(({ id }) => String(id) === String(first?.id)) ??
      0;
    return Math.max(position, 0);
  };

  /** The stored variation of an experiment, or why there is none. */
  const stored = (name: Identifier): Answer | ExperimentVariation => {
    const id = experiments.idOf(name);
    const entry = id === undefined ? undefined : experiments.stored(id);
    if (id === undefined || !entry) {
      return missing(name);
    }
    const [variation = ""] = entry.variations.split(/[,:]/u);
    if (isSkippedVariation(variation)) {
      return { code: 0, exp: name, msg: "user not in experiment" };
    }
    return (
      known[id]?.variations.find((item) => String(item.id) === variation) ?? {
        code: 0,
        exp: name,
        msg: "error getting variation data, check the experiment settings",
      }
    );
  };
  const getVariationData = (
    name: Identifier
  ): Answer & { value?: ExperimentVariation & Fields } => {
    const found = stored(name);
    // SAFETY: A variation is data from JSON, so all its members are values.
    return "code" in found
      ? found
      : { code: 1, exp: name, value: found as ExperimentVariation & Fields };
  };

  return {
    chooseDynamicVariation: (
      name: Identifier,
      variations: PageVariation[],
      options?: ChoiceOptions
    ) => chooseDynamic(name, variations, 1, options)[0] ?? null,
    chooseMultipleDynamicVariation: chooseDynamic,
    chooseMultipleDynamicVariations: chooseDynamic,
    chooseMultipleVariations: choose,
    chooseVariation: choosePosition,
    execute,
    expNameToId: (name: string) => experiments.idOf(name) ?? null,
    forceChooseDynamicVariation: (
      name: Identifier,
      variations: PageVariation[],
      options?: ChoiceOptions
    ) => chooseDynamic(name, variations, 1, forced(options))[0] ?? null,
    forceChooseMultipleDynamicVariations: (
      name: Identifier,
      variations: PageVariation[],
      count: number,
      options?: ChoiceOptions
    ) => chooseDynamic(name, variations, count, forced(options)),
    forceChooseMultipleVariations: (
      name: Identifier,
      count: number,
      options?: ChoiceOptions
    ) => choose(name, count, forced(options)),
    forceChooseVariation: (name: Identifier, options?: ChoiceOptions) =>
      choosePosition(name, forced(options)),
    getCurrentVersionDataStr(name: Identifier) {
      const id = experiments.idOf(name);
      return id === undefined ? null : experiments.versionOf(id);
    },
    getServerVariations: (name: Identifier) =>
      experiments.find(name)?.variations,
    /** The variation of a campaign experience that the visitor was given. */
    getTagVariationProperties(name: Identifier): Answer {
      whenReady(() => reports.metric({ isPerSection: true, type: "ugtvp" }));
      const campaign = findCampaign(name);
      const found = data.otags?.[campaign];
      if (!found) {
        return { code: 0, msg: `Smart Tag ${name} not found`, tag: name };
      }
      const rule = found.rules.find(
        ({ ruleDisjs }) =>
          !ruleDisjs || rules.passesNow(ruleDisjs, Number(campaign))
      );
      if (!rule) {
        throw Object.assign(
          new Error(`no rule matched for Smart Tag ${name}`),
          { code: 0, msg: `no rule matched for Smart Tag ${name}`, tag: name }
        );
      }
      const { value } = getVariationData(rule.smartObject.experiment);
      return value
        ? {
            code: 1,
            tag: name,
            variation: {
              display: rule.smartObject.variations[value.name]?.name,
              id: value.name,
              name: value.name,
            },
          }
        : { code: 0, msg: "no variation found for tag", tag: name };
    },
    getVariationData,
    getVariationProperties(name: Identifier): Fields {
      const found = stored(name);
      return "code" in found ? found : fieldsOf(found.props);
    },
    setVariation(name: Identifier, variation: Identifier): Answer {
      const id = experiments.idOf(name);
      if (id === undefined) {
        return { ...missing(name), variation };
      }
      const variationId = isNumber(variation)
        ? variation
        : experiments.variationIdOf(id, variation);
      if (variationId === undefined) {
        return {
          code: 0,
          exp: name,
          msg: "Variation is not defined",
          variation,
        };
      }
      experiments.set(id, variationId);
      return {
        code: 1,
        exp: name,
        msg: `variation ${variationId} is set for experiment ${id}`,
        variation,
      };
    },
    setVariationByPosition(name: Identifier, position: number): Answer {
      const id = experiments.idOf(name);
      if (id === undefined) {
        return { ...missing(name), pos: position };
      }
      const variation = known[id]?.variations[position];
      if (!variation) {
        return {
          code: 0,
          exp: name,
          msg: `no variation in position ${position}`,
          pos: position,
        };
      }
      experiments.set(id, variation.id);
      return {
        code: 1,
        exp: name,
        msg: `variation at position ${position}is set for experiment ${id}`,
        pos: position,
      };
    },
    varNameToId(name: Identifier, variation: string) {
      const id = experiments.idOf(name);
      return id === undefined
        ? null
        : (experiments.variationIdOf(id, variation) ?? null);
    },
  };
};
export type Choices = ReturnType<typeof createChoices>;
