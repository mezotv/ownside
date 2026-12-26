import { later } from "@ownside/core/client";

import { icon } from "./guide-card.js";
import type { Card, Progress, Theme } from "./guide-card.js";
import type { AnswerValue } from "./guide-conditions.js";
import { box, merge, part, patch } from "./guide-dom.js";
import type { Part, RenderedParts } from "./guide-dom.js";
import { defaultColor, defaultRadius } from "./guide-model.js";
import type { Choice, Feedback, Guide, GuideStep } from "./guide-model.js";
import {
  choiceCard,
  messageCard,
  rankingCard,
  ratingCard,
  textCard,
} from "./guide-questions.js";
import { overlayStyles, placementOf, toggle } from "./guide-styles.js";
import { inspect, isString, numericOf, stringOf } from "./items.js";
import type { Items } from "./items.js";
import type { MessageName } from "./schema.js";
import type { Sink } from "./sink.js";

const rootID = "_lr_guides_root";
const mobileQuery = "screen and (max-width: 500px)";
const questionTypes: ReadonlyMap<string, string> = new Map([
  ["MULTIPLE_CHOICE", "multiple_choice"],
  ["NPS", "nps"],
  ["RANKING", "ranking"],
  ["RATING", "rating"],
  ["TEXT", "text"],
]);

export interface Answer {
  /** The order in which the choices were shown. */
  order?: Choice[] | undefined;
  type: string;
  value?: AnswerValue;
}
export interface Question {
  actionID: string | undefined;
  feedback: Feedback;
  guide: Guide;
  initial: Answer | undefined;
  isSilent: boolean;
  onAnswer: (answer: Answer) => void;
  onBack: (() => void) | undefined;
  onCancel: () => void;
  onError: (error: Error) => void;
  progress: Progress;
  step: GuideStep;
  submissionID: string;
}
interface Shown {
  card: Card;
  key: string;
  parts: RenderedParts;
  redraw: () => void;
  root: Element;
}
type CreateCard = (refresh: () => void) => Card;

const themeOf = ({ primaryColor, radius }: Guide): Theme => ({
  primary: primaryColor,
  radius,
});
const isTexts = (value: AnswerValue | undefined): value is string[] =>
  Array.isArray(value) && value.every((entry) => isString(inspect(entry)));
const isChoices = (value: AnswerValue | undefined): value is Choice[] =>
  Array.isArray(value) && value.every((entry) => !isString(inspect(entry)));
const wholeOr = (value: number | undefined, fallback: number) =>
  value !== undefined && Number.isFinite(value) ? Math.trunc(value) : fallback;
/** Without an ID the question is one of an older kind, which has a fixed scale. */
const rangeOf = (
  { ratingMax, ratingMin }: Feedback,
  isFixed: boolean
): readonly [number, number] => {
  const low = isFixed ? 0 : wholeOr(ratingMin, 0);
  const high = isFixed ? 10 : wholeOr(ratingMax, 10);
  return [Math.min(low, high), Math.max(low, high)];
};

/** The button at the edge of the page that opens a persistent guide. */
const toggleCard = (
  { primary, radius }: Theme,
  placement: string,
  onClick: () => void,
  refresh: () => void,
  whenPainted: (task: () => void) => void
): Card => {
  let isHovered = false;
  let isPressed = false;
  let isVisible = false;
  const change = (hovered: boolean, pressed: boolean) => () => {
    isHovered = hovered;
    isPressed = pressed;
    refresh();
  };
  whenPainted(() => {
    isVisible = true;
    refresh();
  });
  const corner = Math.max(4, radius / 2);
  const stateStyle = () => {
    if (isPressed) {
      return { filter: "filter:brightness(0.92)", shadow: "1px 4px" };
    }
    return isHovered
      ? { filter: "filter:brightness(1.12)", shadow: "4px 12px" }
      : { filter: undefined, shadow: "2px 8px" };
  };
  const strengths = new Map([
    ["1px 4px", "0.2"],
    ["2px 8px", "0.18"],
    ["4px 12px", "0.22"],
  ]);
  return () => {
    const { filter, shadow } = stateStyle();
    return box(
      merge(toggle.place, placementOf(placement).toggle),
      part(
        "button",
        {
          on: {
            click: onClick,
            mousedown: () => change(isHovered, true)(),
            mouseenter: () => change(true, isPressed)(),
            mouseleave: change(false, false),
            mouseup: () => change(isHovered, false)(),
          },
          style: merge(
            toggle.button,
            `border-radius:${corner}px ${corner}px 0 0;background-color:${primary};border:1px solid ${primary};box-shadow:0 ${shadow} rgba(0,0,0,${strengths.get(shadow) ?? ""});opacity:${isVisible ? 1 : 0};transform:translateY(${isVisible ? "0" : "8px"})`,
            filter
          ),
        },
        part(
          "span",
          { style: toggle.iconBox },
          icon(
            "0 0 24 24",
            {
              d: "M4 3h16a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-9l-6 4v-4H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z",
              fill: "currentColor",
            },
            { fill: "none", style: toggle.icon }
          )
        ),
        part("span", { style: toggle.label }, "Feedback")
      )
    );
  };
};

/** The element for guides, which is added when it is needed. */
const openRoot = () => {
  const known = document.querySelector(`#${rootID}`);
  if (known) {
    return known;
  }
  const root = document.createElement("div");
  root.id = rootID;
  document.body.append(root);
  return root;
};
const ignoreAnswer = () => {
  // Answers of a preview go nowhere.
};

/** Draw one guide at a time into an element that this module adds to the page. */
export const createGuideView = (sink: Sink, signal: AbortSignal) => {
  let shown: Shown | undefined;
  const media = globalThis.matchMedia?.(mobileQuery);
  media?.addEventListener("change", () => shown?.redraw(), { signal });
  const isMobile = () => media?.matches ?? false;
  const whenPainted = (task: () => void) => {
    requestAnimationFrame(() => {
      if (!signal.aborted) {
        task();
      }
    });
  };
  const clear = (root: Element) => {
    if (shown?.root === root) {
      shown = undefined;
    }
    root.replaceChildren();
  };
  const show = (
    placement: string,
    key: string,
    createCard: CreateCard,
    onError: (error: Error) => void
  ) => {
    const root = openRoot();
    later(signal, 0, () => {
      const previous = shown?.root === root ? shown : undefined;
      const draw = (state: Shown) => {
        if (shown !== state) {
          return;
        }
        try {
          const place = isMobile()
            ? overlayStyles.mobile
            : overlayStyles.desktop;
          const drawn: Part = { ...state.card(), key };
          state.parts = patch(root, state.parts, [
            box(merge(place, placementOf(placement).overlay), drawn),
          ]);
        } catch (error) {
          clear(root);
          onError(error instanceof Error ? error : new Error(String(error)));
        }
      };
      const state: Shown = {
        card: () => box(merge()),
        key,
        parts: previous?.parts ?? [],
        redraw: () => draw(state),
        root,
      };
      state.card =
        previous?.key === key ? previous.card : createCard(state.redraw);
      shown = state;
      draw(state);
    });
    return root;
  };

  /** Build the card for a question, together with the events that report its answer. */
  const createQuestion = (
    question: Question,
    root: () => Element | undefined
  ) => {
    const { actionID, feedback, guide, initial, isSilent, progress } = question;
    const { onAnswer, step, submissionID } = question;
    const report = (type: MessageName, data: Items) => {
      if (isSilent) {
        return;
      }
      sink.add(type, () => ({
        actionID,
        guideID: guide.uuid,
        guideName: guide.name,
        questionDescription: feedback.description,
        questionIndex: progress.current || 1,
        questionTitle: feedback.content,
        questionType: questionTypes.get(feedback.type) ?? "",
        stepID: step.uuid,
        submissionID,
        ...data,
      }));
    };
    const cancel = () => {
      const element = root();
      if (element) {
        clear(element);
      }
      question.onCancel();
    };
    const create = (refresh: () => void): Card => {
      const base = {
        buttonText: feedback.buttonText ?? "Submit",
        content: feedback.content,
        description: feedback.description,
        isMobile,
        isRequired: feedback.isRequired,
        onBack: question.onBack,
        onCancel: cancel,
        progress: progress.total > 1 ? progress : undefined,
        refresh,
        theme: themeOf(guide),
      };
      const value = initial?.type === feedback.type ? initial.value : undefined;
      const { type } = feedback;
      switch (type) {
        case "END_SCREEN": {
          const finish = (action: string) => {
            report("feedback.EndScreenActionEvent", { action });
            onAnswer({ type });
          };
          return messageCard({
            ...base,
            buttonText: feedback.buttonText ?? "Done",
            onCancel() {
              finish("dismiss");
              cancel();
            },
            onContinue: () => finish("submit"),
          });
        }
        case "MULTIPLE_CHOICE": {
          return choiceCard({
            ...base,
            allowMultiple: feedback.allowMultiple,
            choices: feedback.choices,
            initial: isChoices(value) ? value : undefined,
            initialOrder: value === undefined ? undefined : initial?.order,
            isRandomized: feedback.isRandomized,
            onSubmit(selected, order) {
              report("feedback.ChoiceResponse", {
                selectedChoices: selected.map((entry) => ({ ...entry })),
              });
              onAnswer({ order, type, value: selected });
            },
            whenDrawn: whenPainted,
          });
        }
        case "NPS":
        case "RATING": {
          const range = rangeOf(feedback, actionID === undefined);
          const [ratingMin, ratingMax] = range;
          return ratingCard({
            ...base,
            high: feedback.ratingHighLabel,
            initial: numericOf(inspect(value)),
            low: feedback.ratingLowLabel,
            onSubmit(rating) {
              if (rating !== null) {
                report("feedback.RatingResponse", {
                  rating,
                  ratingMax,
                  ratingMin,
                });
              }
              onAnswer({ type, value: rating });
            },
            range,
            style: feedback.ratingStyle,
          });
        }
        case "RANKING": {
          return rankingCard({
            ...base,
            entries: feedback.rankingOptions,
            initial: isTexts(value) ? value : undefined,
            isRandomized: feedback.isRandomized,
            onSubmit(order) {
              report("feedback.RankingResponse", { ranking: order });
              onAnswer({ type, value: order });
            },
          });
        }
        case "TEXT": {
          return textCard({
            ...base,
            initial: stringOf(inspect(value)),
            longest: feedback.longestText,
            onSubmit(text) {
              if (text !== "") {
                report("feedback.FeedbackResponse", { userFeedback: text });
              }
              onAnswer({ type, value: text });
            },
            placeholder: feedback.placeholder,
          });
        }
        case "WELCOME_SCREEN": {
          return messageCard({
            ...base,
            buttonText: feedback.buttonText ?? "Continue",
            onContinue: () => onAnswer({ type }),
          });
        }
        default: {
          question.onError(
            new Error("Encountered unknown feedback response type")
          );
          return () => box(merge());
        }
      }
    };
    return create;
  };

  return {
    remove() {
      shown = undefined;
      document.querySelector(`#${rootID}`)?.remove();
    },
    showPreview({
      feedback,
      isPersistent,
      placement,
      rating,
    }: {
      feedback: string;
      isPersistent: boolean;
      placement: string;
      rating: string | undefined;
    }) {
      const theme = { primary: defaultColor, radius: defaultRadius };
      const base = {
        buttonText: "Submit",
        description: "",
        isMobile,
        isRequired: true,
        onBack: undefined,
        progress: undefined,
        theme,
      };
      let root: Element | undefined;
      const open = (name: "feedback" | "rating" | "toggle") => {
        const create: Record<typeof name, CreateCard> = {
          feedback: (refresh) =>
            textCard({
              ...base,
              content: feedback,
              initial: "This is where visitors give feedback.",
              isReadOnly: true,
              longest: 1000,
              onCancel: () => (isPersistent ? open("toggle") : ignoreAnswer()),
              onSubmit: ignoreAnswer,
              placeholder: undefined,
              refresh,
            }),
          rating: (refresh) =>
            ratingCard({
              ...base,
              content: rating ?? "",
              high: "",
              initial: undefined,
              low: "",
              onCancel() {
                if (isPersistent) {
                  open("toggle");
                } else if (root) {
                  clear(root);
                }
              },
              onSubmit: () => open("feedback"),
              range: [0, 10],
              refresh,
              style: undefined,
            }),
          toggle: (refresh) =>
            toggleCard(
              theme,
              placement,
              () => open(rating === undefined ? "feedback" : "rating"),
              refresh,
              whenPainted
            ),
        };
        root = show(placement, name, create[name], ignoreAnswer);
      };
      if (isPersistent) {
        open("toggle");
      } else {
        open(rating === undefined ? "feedback" : "rating");
      }
    },
    showQuestion(question: Question) {
      const { guide, submissionID } = question;
      const root: Element = show(
        guide.placement,
        `${submissionID}|${question.actionID ?? ""}|${question.progress.current}`,
        createQuestion(question, () => root),
        question.onError
      );
    },
    showToggle(
      guide: Guide,
      onClick: () => void,
      onError: (error: Error) => void
    ) {
      show(
        guide.placement,
        `toggle|${guide.uuid}`,
        (refresh) =>
          toggleCard(
            themeOf(guide),
            guide.placement,
            onClick,
            refresh,
            whenPainted
          ),
        onError
      );
    },
  };
};
export type GuideView = ReturnType<typeof createGuideView>;
