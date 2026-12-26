import { fieldsOf, isNumber, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { openBanner } from "@ownside/widget/banner";
import { element } from "@ownside/widget/dom";
import { openModal } from "@ownside/widget/modal";

import { idOf, rowsOf, triggers } from "./data.js";
import type { Services } from "./services.js";
import { button, content, reactions } from "./ui.js";

/** Numbers that the service uses for question types. */
const kinds = { dropdown: 2, multiple: 4, scale: 3, text: 1 };
const thanksStep = 3;

type Answers = Map<string, Value>;
type Answer = (value: Value) => void;

const choicesOf = (data: Fields) =>
  listOf(data.options).map((item) => {
    const { label, text, value } = fieldsOf(item);
    return textOf(label) ?? textOf(text) ?? idOf(value ?? item);
  });

const dropdown = (data: Fields, label: string, answer: Answer) => {
  const select = element(
    "select",
    { "aria-label": label },
    element("option", { value: "" }),
    ...choicesOf(data).map((text) => element("option", { value: text }, text))
  );
  select.addEventListener("change", () => answer(select.value));
  return select;
};

const multiple = ({ labels }: Services, data: Fields, answer: Answer) => {
  const chosen = new Set<string>();
  const report = () => answer([...chosen]);
  const option = (text: string) => {
    const input = element("input", { type: "checkbox" });
    input.addEventListener("change", () => {
      if (input.checked) {
        chosen.add(text);
      } else {
        chosen.delete(text);
      }
      report();
    });
    return element("label", { class: "option" }, input, text);
  };
  const other = element("input", { "aria-label": labels.other, type: "text" });
  let previous = "";
  other.addEventListener("input", () => {
    chosen.delete(previous);
    previous = other.value.trim();
    if (previous) {
      chosen.add(previous);
    }
    report();
  });
  return element(
    "div",
    { role: "group" },
    ...choicesOf(data).map(option),
    data.include_other_option ? other : null
  );
};

const scale = (data: Fields, answer: Answer) => {
  const emojis = listOf(data.options).flatMap((item) => {
    const { unicode_emoticon, value } = fieldsOf(item);
    const text = textOf(unicode_emoticon);
    return text ? [{ index: Number(value), text }] : [];
  });
  const first = isNumber(data.scale_start) ? data.scale_start : 1;
  const last = isNumber(data.scale_end) ? data.scale_end : 5;
  const numbers = Array.from(
    { length: Math.min(Math.max(last - first + 1, 0), 11) },
    (_, offset) => ({
      index: first + offset,
      text: data.type === "stars" ? "★" : String(first + offset),
    })
  );
  const node = reactions(
    emojis.length ? emojis : numbers,
    undefined,
    ({ index }) => answer(String(index))
  );
  if (data.type === "stars") {
    for (const [offset, star] of [...node.children].entries()) {
      star.setAttribute("aria-label", String(first + offset));
    }
  }
  return element(
    "div",
    {},
    node,
    element(
      "p",
      { class: "powered" },
      [data.lower_label, data.upper_label]
        .flatMap((text) => textOf(text) ?? [])
        .join(" – ")
    )
  );
};

const written = (
  question: Fields,
  data: Fields,
  label: string,
  answer: Answer
) => {
  const long = question.question_type === kinds.text;
  const kind = textOf(data.validation_type) ?? textOf(data.input_type) ?? "";
  const input = element(long ? "textarea" : "input", {
    "aria-label": label,
    placeholder: textOf(data.placeholder),
    type: long
      ? undefined
      : ({ email: "email", number: "number", phone: "tel" }[kind] ?? "text"),
  });
  input.addEventListener("input", () => answer(input.value.trim()));
  return input;
};

const drawQuestion = (
  services: Services,
  question: Fields,
  answers: Answers
) => {
  const data = fieldsOf(question.data);
  const id = idOf(question.id);
  const title = content(question.blocks);
  const label = title.textContent ?? "";
  const error = element(
    "p",
    { hidden: true, role: "alert" },
    services.labels.required
  );
  const answer: Answer = (value) => {
    error.hidden = true;
    if (value === "" || (Array.isArray(value) && !value.length)) {
      answers.delete(id);
    } else {
      answers.set(id, value);
    }
  };
  const control = () => {
    switch (question.question_type) {
      case kinds.dropdown: {
        return dropdown(data, label, answer);
      }
      case kinds.multiple: {
        return multiple(services, data, answer);
      }
      case kinds.scale: {
        return scale(data, answer);
      }
      default: {
        return written(question, data, label, answer);
      }
    }
  };
  return {
    check() {
      const missing = data.required === true && !answers.has(id);
      error.hidden = !missing;
      return !missing;
    },
    id,
    node: element("div", { class: "question" }, title, control(), error),
  };
};

export const createSurveys = (services: Services) => {
  const { labels, openLink, overlay, session } = services;
  let close: (() => void) | undefined;

  const show = (survey: Fields) => {
    const steps = rowsOf(survey.steps);
    if (close || !steps.length) {
      return;
    }
    const path = `/surveys/${idOf(survey.id)}`;
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    const shared = {
      survey_progress_id: survey.survey_progress_id,
      is_preview: false,
    };
    const body = element("div", { class: "rich" });
    let finished = false;
    const end = () => {
      close?.();
      close = undefined;
    };
    const draw = (step: Fields) => {
      const answers: Answers = new Map();
      const questions = rowsOf(step.questions).map((question) =>
        drawQuestion(services, question, answers)
      );
      const position = steps.findIndex(
        (item) => idOf(item.id) === idOf(step.id)
      );
      const last = position === steps.length - 1;
      const thanks =
        step.step_type === thanksStep || (last && !questions.length);
      finished = thanks;
      const submit = async () => {
        if (thanks) {
          end();
          return;
        }
        if (questions.map((question) => question.check()).includes(false)) {
          return;
        }
        // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
        next.disabled = true;
        const answer = await session.read(`${path}/submit`, {
          ...shared,
          current_step_id: step.id,
          responses: JSON.stringify(
            questions.flatMap(({ id }) =>
              answers.has(id)
                ? [{ question_id: id, response: answers.get(id) }]
                : []
            )
          ),
        });
        // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
        next.disabled = false;
        if (!answer) {
          return;
        }
        const following = fieldsOf(answer.next_step);
        if (following.id) {
          draw(following);
        } else {
          end();
        }
      };
      const lastLabel = last ? labels.submit : labels.next;
      const next = button(
        textOf(step.custom_button_text) ?? (thanks ? labels.done : lastLabel),
        () => {
          void submit();
        },
        "primary"
      );
      const progress = element("progress", {
        "aria-label": labels.survey,
        max: steps.length,
        value: position + 1,
      });
      progress.hidden = !survey.show_progress_bar || position === -1;
      body.replaceChildren(
        progress,
        content(step.blocks),
        ...questions.map(({ node }) => node),
        ...rowsOf(step.actions).flatMap((action) => {
          const url = textOf(action.web_url);
          return url
            ? [button(textOf(action.action_title) ?? url, () => openLink(url))]
            : [];
        }),
        next
      );
    };
    const [first] = steps;
    if (first) {
      draw(first);
    }
    const options = {
      closeLabel: labels.dismiss,
      dismissible: survey.dismissible !== false,
      label: labels.survey,
      onDismiss() {
        close = undefined;
        if (!finished) {
          void session.read(`${path}/dismiss`, shared);
        }
      },
    };
    const view =
      survey.format === 0
        ? openBanner(overlay(), body, { ...options, position: "bottom" })
        : openModal(overlay(), body, options);
    close = view.dispose;
  };
  return {
    show,
    async start(id: string, trigger: number = triggers.code) {
      const answer = await session.read(`/surveys/${id}/fetch`, {
        is_preview: false,
        trigger_method: trigger,
      });
      show(fieldsOf(answer?.survey));
    },
  };
};
