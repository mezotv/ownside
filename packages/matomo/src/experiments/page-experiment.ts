import type { AbTesting } from "./ab-testing.js";
import { Experiment } from "./experiment.js";
import type { ExperimentOptions } from "./experiment.js";

type PageExperimentClass = (new (options: ExperimentOptions) => Experiment) &
  Pick<typeof Experiment, "NAME_ORIGINAL_VARIATION">;

/** The class that pages use as Matomo.AbTesting.Experiment. */
export const pageExperiment = (plugin: AbTesting): PageExperimentClass =>
  class PageExperiment extends Experiment {
    constructor(options: ExperimentOptions) {
      super(plugin, options);
    }
  };
