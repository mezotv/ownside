import type { Fields } from "@ownside/core/values";
import { textOf } from "@ownside/core/values";

import { createAnswerMarks } from "./answer-marks.js";
import { createAnswerMemory } from "./answer-memory.js";
import type { Context } from "./context.js";
import type { GuideActions } from "./guide-actions.js";
import type { GuideDeck } from "./guide-deck.js";
import type { GuideEvents } from "./guide-events.js";
import type { GuideHandles } from "./guide-handles.js";
import type { Mark } from "./guide-marks.js";
import type { GuideScript } from "./guide-scripts.js";
import { addNamedRules } from "./guide-styles.js";
import { createMetadataMarks } from "./metadata-marks.js";
import { createBranching, createSkipping } from "./poll-marks.js";
import { createRequiredMarks } from "./required-marks.js";
import { yesNoRules } from "./yes-no-polls.js";

interface GuideMarkdownOptions {
  actions: GuideActions;
  context: Context;
  deck: GuideDeck;
  events: GuideEvents;
  handles: GuideHandles;
}
/** Marks in the texts of guides that add features to them: the `guideMarkdown` setting. */
export const createGuideMarkdown = ({
  actions,
  context,
  deck,
  events,
  handles,
}: GuideMarkdownOptions): GuideScript[] => {
  const { config, metadata, signal } = context;
  if (!config.flag("guideMarkdown")) {
    return [];
  }
  const isOn = config.value("guidePollAutoAdvance") === true;
  const memory = createAnswerMemory(context);
  if (isOn) {
    const remove = addNamedRules(
      "_pendo-guide-yes-no-selected",
      yesNoRules,
      config
    );
    signal.addEventListener("abort", remove, { once: true });
  }
  const marks: Mark[] = [
    ...createAnswerMarks(memory, deck, isOn),
    createBranching(deck),
    createMetadataMarks(metadata.current),
    createRequiredMarks({
      act: (step, { action, parameters }: Fields, element) =>
        actions.run(step, {
          action: textOf(action) ?? "",
          element,
          parameters,
        }),
      config,
      isOn,
      memory,
      report: (step, id, action) =>
        events.activity(step, {
          ui_element_actions: [action],
          ui_element_id: id,
          ui_element_type: "BUTTON",
        }),
      signal,
    }),
    createSkipping(deck, handles),
  ];
  return marks.map(({ accepts, run }) => ({
    script(handle) {
      const step = handles.stepOf(handle);
      if (step) {
        run(step, (name, listener) => this.on(name, listener));
      }
    },
    test(handle) {
      const step = handles.stepOf(handle);
      return step !== undefined && accepts(step);
    },
  }));
};
