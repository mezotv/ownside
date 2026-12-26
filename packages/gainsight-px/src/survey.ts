import { later } from "@ownside/core/client";

import type { EngagementTools, Presenter } from "./engagement-tools.js";
import type { Engagement } from "./engagement.js";
import { isPositive } from "./engagement.js";
import { SurveyRun } from "./survey-run.js";
import type { SurveyMemory } from "./survey-run.js";

const second = 1000;

/** Shows surveys: scores, thumbs, and lists or pages of questions. */
export class Survey implements Presenter {
  #cancel: (() => void) | undefined;
  #run: SurveyRun | undefined;
  readonly #memory: SurveyMemory;
  readonly #tools: EngagementTools;
  readonly #type: string;
  constructor(type: string, tools: EngagementTools, memory: SurveyMemory) {
    this.#memory = memory;
    this.#tools = tools;
    this.#type = type;
  }
  show(engagement: Engagement) {
    const { signal } = this.#tools.host.run;
    const { delay, timeout } = engagement.content;

    this.#run?.release();
    this.#run = undefined;
    // People who open a survey themselves need not wait for it.
    const isAutomatic = engagement.fields.activationType === "a";
    const open = () => {
      const run = new SurveyRun(engagement, this.#tools, this.#memory);
      this.#run = run;
      if (isAutomatic && isPositive(timeout)) {
        this.#cancel = later(signal, Number(timeout) * second, () =>
          run.close()
        );
      }
    };
    if (isAutomatic && isPositive(delay)) {
      this.#cancel = later(signal, Number(delay) * second, open);
    } else {
      open();
    }
  }
  close() {
    this.#cancel?.();
    if (this.#run) {
      this.#run.close();
    } else {
      this.#tools.finish(this.#type);
    }
  }
}
