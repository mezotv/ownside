import { parseValue } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import { inDays } from "../clock.js";
import { LOG } from "../logs.js";
import type { Carrier } from "./carrier.js";
import { ancestorOf } from "./dom.js";
import type { ShownTemplate, TemplateTools } from "./shown-template.js";

/** A page's request to count an answer of a poll in a story. */
export interface PollVote {
  callback: (reply: { currentElement: Element; results: Value }) => void;
  clickedButton: HTMLElement;
}
const votes = new Map([
  ["first", "A"],
  ["second", "B"],
]);
const nameOf = (button: HTMLElement) =>
  ancestorOf(button, "[data-element-name]")?.dataset.elementName ?? "";

/** Count the votes in stories. */
export const followPolls = (
  { id, life }: ShownTemplate,
  { parts, site }: TemplateTools,
  carrier: Carrier
) => {
  const { bus, settings, store } = site;
  const count = ({ callback: receive, clickedButton: button }: PollVote) => {
    const vote = votes.get(button.dataset.buttonType ?? "");
    if (!vote || button.closest<HTMLElement>(".voted")) {
      return;
    }
    const story =
      Number(
        button
          .closest<HTMLElement>(".story-viewer")
          ?.dataset.storyId?.split("-")[1] ?? 0
      ) + 1;
    const survey = Number(
      button.closest<HTMLElement>(".ins-poll-content")?.dataset.surveyId ?? 0
    );
    parts.logs.send(LOG.story, {
      campaignId: id,
      logType: "poll",
      storyId: story,
      surveyId: survey,
      vote,
    });
    carrier.post(
      "v2/form/instory/vote/poll",
      {
        camp_id: id,
        partner: settings.partner.pName,
        poll_id: survey,
        story_id: story,
        vote,
      },
      ({ ok, text }) => {
        if (!ok) {
          return;
        }
        const results = parseValue(text || "{}");
        receive({ currentElement: button, results });
        store.set(
          `ins-poll-results-${id}-${story}`,
          { clickedPoll: nameOf(button), pollResults: results },
          { expires: inDays(7) }
        );
      }
    );
  };
  bus.on<PollVote>(life, `set:instory:poll:results${id}`, count);
};
