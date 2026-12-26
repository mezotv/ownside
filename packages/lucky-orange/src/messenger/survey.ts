import {
  fieldsOf,
  isFields,
  isPresent,
  listOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Campaign } from "./campaigns.js";
import { createCard, headingOf } from "./card.js";
import type { Kit } from "./kit.js";
import type { Model } from "./model.js";
import { createAnswers, isLowRating } from "./survey-questions.js";
import { createPoweredBy } from "./window.js";

const isAnswered = (value: Value) =>
  Array.isArray(value) ? value.length > 0 : Boolean(value);

/** Ask the questions of a survey one after the other. */
export const createSurvey = (kit: Kit, model: Model, survey: Campaign) => {
  const { button, link, make } = kit;
  const { surveys } = model;
  const { invite: inviteSettings, questions, thanks } = survey.settings;
  const invite = fieldsOf(inviteSettings);
  const list = listOf(fieldsOf(questions).data).filter(isFields);
  const createdAt = Date.now();
  const responses = new Map<string, Value>();
  const statistics: Fields = {};
  let index = 0;
  let hasStarted = false;
  let isSubmitted = false;
  let isLow = false;
  let askedAt = Date.now();

  const measure = () => {
    const now = Date.now();
    const id = textOf(list[index]?.id);
    if (hasStarted && id) {
      statistics[id] = { timeSpent: now - askedAt };
    }
    askedAt = now;
  };
  const submit = () => {
    if (isSubmitted) {
      return;
    }
    measure();
    isSubmitted = true;
    surveys.track("Responded", survey, {
      responses: Object.fromEntries(responses),
      statistics,
    });
    surveys.settle(survey);
  };
  const close = () => {
    if ([...responses.values()].some((value) => value !== undefined)) {
      submit();
    }
    if (isSubmitted) {
      surveys.close();
    } else {
      surveys.refuse(survey);
    }
  };
  const card = createCard(kit, { label: "Survey", onClose: close });
  const sendFeedback = (feedback: string) => {
    if (feedback) {
      surveys.track("Feedback Given", survey, {
        feedback,
        words: feedback.split(" "),
      });
      surveys.close();
    }
  };
  const createFeedback = (about: Fields) => {
    const placeholder = textOf(about.placeholder) || "Tell us more...";
    const field = make("textarea", {
      "aria-label": placeholder,
      placeholder,
      rows: "2",
    });
    field.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        sendFeedback(field.value);
      }
    });
    return make(
      "div",
      { class: "row feedback" },
      field,
      button("Send", () => sendFeedback(field.value), {
        class: "icon send",
        icon: "send",
      })
    );
  };
  const showThanks = () => {
    const all = fieldsOf(thanks);
    const low = fieldsOf(all.lowRating);
    const about = isLow && low.enabled ? low : fieldsOf(all.default);
    const action = fieldsOf(about.button);
    const label = textOf(action.label) ?? "";
    card.show(
      headingOf(kit, textOf(about.title), textOf(about.description)),
      about.allowFeedback ? createFeedback(about) : undefined,
      !about.allowFeedback && action.active
        ? link(textOf(action.link), label, { class: "button primary" })
        : undefined,
      createPoweredBy(kit, model)
    );
    submit();
  };
  const steps = {
    finish() {
      if (isPresent(responses.get(String(list[index]?.id)))) {
        showThanks();
      }
    },
    go(next: number) {
      measure();
      index = next;
      steps.show();
    },
    show() {
      const question = list[index];
      if (!question) {
        return;
      }
      const id = String(question.id);
      const isSingle = list.length === 1;
      const isLast = index === list.length - 1;
      const { multipleSelect, title } = fieldsOf(question.meta);
      const needsButton =
        question.type === "longText" || multipleSelect === true;
      const send = button("Send", steps.finish, { class: "primary send" });
      const update = () => {
        send.disabled = !isAnswered(responses.get(id));
      };
      const answers = createAnswers(kit, {
        answer(value, isComplete) {
          responses.set(id, value);
          update();
          if (isComplete) {
            isLow = isLowRating(question, value);
            if (isSingle) {
              showThanks();
            } else if (!isLast) {
              steps.go(index + 1);
            }
          }
        },
        question,
        value: responses.get(id),
      });
      update();
      const next = button(
        isLast ? "Send" : "Next",
        () => (isLast ? steps.finish() : steps.go(index + 1)),
        { class: "primary next" }
      );
      const pages = make(
        "div",
        { class: "row pages" },
        index > 0
          ? button("Prev", () => steps.go(index - 1), { class: "previous" })
          : make("span"),
        make("span", {}, `${index + 1} / ${list.length}`),
        next
      );
      card.show(
        headingOf(
          kit,
          textOf(title) ?? textOf(question.title),
          textOf(question.subtitle)
        ),
        answers,
        isSingle ? undefined : pages,
        isSingle && needsButton ? send : undefined
      );
    },
  };
  const start = () => {
    hasStarted = true;
    askedAt = Date.now();
    surveys.track("Started", survey, { timeToStart: askedAt - createdAt });
    steps.show();
  };

  surveys.track("Viewed", survey);
  if (invite.enabled) {
    card.show(
      headingOf(
        kit,
        textOf(invite.title),
        invite.includeSubtitle ? textOf(invite.subtitle) : undefined
      ),
      make(
        "div",
        { class: "row invite" },
        button(
          textOf(invite.buttonNoLabel) || "No thanks",
          () => surveys.refuse(survey),
          { class: "decline" }
        ),
        button(textOf(invite.buttonYesLabel) || "Sure", start, {
          class: "primary accept",
        })
      )
    );
  } else {
    start();
  }
  return card.element;
};
