import { fieldsOf, listOf, numberOf, textOf } from "@ownside/core/values";
import type { Child } from "@ownside/widget/dom";
import { element } from "@ownside/widget/dom";

import type { Hub } from "../context.js";
import { drawIcon } from "../icons.js";
import type { IconName } from "../icons.js";
import { box, button, card, heading, paragraph } from "../parts.js";
import { quietly } from "../quietly.js";
import type { Conversation } from "./conversation.js";

const faces = ["😫", "😞", "😕", "🙂", "🤩"];
const flat: IconName[] = [
  "faceAwful",
  "faceBad",
  "faceFair",
  "faceGood",
  "faceGreat",
];
/** How the service names the looks of the marks and the kinds of a question. */
const looks = { flat: 1, stars: 2 };
const kinds = { both: 2, text: 0 };

/** Ask how the conversation was. The answer stays for as long as the page does. */
export const buildSurvey = (
  hub: Hub,
  conversation: Conversation,
  signal: AbortSignal
) => {
  const { client, reporter, say, store } = hub;
  const { ticketId = "" } = conversation;
  const node = box("k-contents");
  const query = store.keyed(`survey ${ticketId}`, () =>
    client.askAsVisitor(
      `csat/settings?${new URLSearchParams({ company_id: client.account, ticket_id: ticketId })}`
    )
  );
  let rating: number | null = null;
  let isDone = false;
  let isDrawn = false;

  const send = (label: string, answer: string) => {
    isDone = true;
    reporter.track("CSAT Submitted", {}, { isOfProfile: false });
    void quietly(
      client.askAsVisitor("csat/submission", {
        body: {
          answers: [{ answer, question_label: label, rating }],
          company_id: client.account,
          ticket_id: ticketId,
        },
        method: "POST",
      })
    );
    node.replaceChildren(
      card(
        [
          paragraph("normal", say("customerHub.chat.csat.thankYou"), {
            className: "k-center k-thanks",
          }),
        ],
        { className: "k-survey" }
      )
    );
  };

  const draw = () => {
    const settings = fieldsOf(query.data);
    if (isDone || isDrawn || query.status !== "ready") {
      return;
    }
    if (settings.csatEnabled !== true) {
      return;
    }
    isDrawn = true;
    const question = fieldsOf(listOf(settings.questions)[0]);
    const label =
      textOf(question.content) || say("customerHub.chat.csat.message");
    const kind = numberOf(question.questionType);
    const look = numberOf(settings.iconType);
    const hasText = kind === kinds.both || kind === kinds.text;
    const text = element("textarea", {
      class: "kl-hub-input k-survey-text",
      placeholder:
        textOf(question.textPlaceholder) ||
        say("customerHub.chat.csat.textPlaceholder"),
      rows: 1,
    });
    const submit = button(say("customerHub.chat.csat.submit"), {
      disabled: true,
      isFull: true,
      onClick: () => send(label, text.value),
    });
    const drawMark = (index: number): Child => {
      switch (look) {
        case looks.flat: {
          return drawIcon(flat[index] ?? "circle", 32);
        }
        case looks.stars: {
          return drawIcon("star", 20, true);
        }
        default: {
          return element("span", { class: "k-face" }, faces[index] ?? "");
        }
      }
    };
    const marks = faces.map((_, index) => {
      const mark = element(
        "button",
        {
          "aria-label": say("customerHub.chat.csat.ratingLabel", {
            rating: index + 1,
          }),
          class: "kl-hub-button kl-hub-button-secondary k-mark",
          type: "button",
        },
        drawMark(index)
      );
      mark.addEventListener("click", () => {
        rating = index + 1;
        if (kind !== kinds.both) {
          send(label, text.value);
          return;
        }
        for (const [position, other] of marks.entries()) {
          other.classList.toggle("k-chosen", position === index);
          other.classList.toggle("k-lit", position <= index);
        }
        submit.toggleAttribute("disabled", false);
      });
      return mark;
    });
    node.replaceChildren(
      card(
        [
          box("k-survey-head", heading(4, label)),
          box(
            "k-survey-body",
            box(`k-marks ${look === looks.stars ? "k-stars" : ""}`, ...marks),
            hasText ? text : undefined,
            hasText ? submit : undefined
          ),
        ],
        { className: "k-survey" }
      )
    );
  };
  query.use(signal, draw);
  draw();
  return node;
};
