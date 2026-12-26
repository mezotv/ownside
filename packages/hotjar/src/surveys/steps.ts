import { element } from "@ownside/widget/dom";
import { renderContent } from "@ownside/widget/rich-text";

import type { Reply } from "./answers.js";
import type { SurveyContext } from "./context.js";
import { createControl, scaleRange } from "./controls.js";
import type { SurveyLabels } from "./labels.js";
import { decorate, image } from "./look.js";
import { pictureUrl } from "./model.js";
import type { Poll, Question } from "./model.js";

const consentUrl = "https://www.hotjarconsent.com";

interface StepOptions {
  context: SurveyContext;
  labels: SurveyLabels;
  poll: Poll;
}
const newTab = (href: string, text: string, label?: string) =>
  element(
    "a",
    { "aria-label": label, href, rel: "noopener noreferrer", target: "_blank" },
    text
  );
export const button = (
  text: string,
  className: string,
  onClick: () => void
) => {
  const node = element("button", { class: className, type: "button" }, text);
  node.addEventListener("click", onClick);
  return node;
};

const pictureOf = ({ picture }: Question, { context, labels }: StepOptions) =>
  picture &&
  element(
    "div",
    { class: "picture fields", id: "picture" },
    image(
      pictureUrl(picture.thumbnail, context.hosts.images),
      picture.alt,
      "thumbnail"
    ),
    newTab(pictureUrl(picture.path, context.hosts.images), labels.openInTab)
  );
const named = (value: number, label = "") =>
  label ? `${value} (${label})` : String(value);
const describeScale = (question: Question, { labels }: StepOptions) => {
  const range = scaleRange(question);
  if (!range) {
    return;
  }
  const [low, high] = question.labels;
  return labels.scale
    .replace("{min}", () => named(range[0], low))
    .replace("{max}", () => named(range[1], high));
};

export interface QuestionActions {
  advance: (reply: Reply | undefined, isSkipped: boolean) => void;
  /** A reply from before the page was loaded again. */
  draft?: Reply | undefined;
  interact: () => void;
  onChange?: (reply: Reply) => void;
}
/** Show one question with its control and buttons. */
export const questionStep = (
  question: Question,
  options: StepOptions,
  { advance, draft, interact, onChange }: QuestionActions
) => {
  const { context, labels, poll } = options;
  const isTitle = question.type === "title-and-description";
  let reply = draft;
  const next = button(labels.next, "primary", () => advance(reply, false));
  next.disabled = !(isTitle || draft);
  const scale = describeScale(question, options);
  const control = createControl(question, {
    css: poll.css,
    describedBy: "details picture scale",
    draft,
    labelledBy: "question",
    labels,
    onChange(changed, isValid) {
      interact();
      reply = changed;
      next.disabled = !isValid;
      if (isValid) {
        onChange?.(changed);
      }
    },
    onSubmit: () => advance(reply, false),
  });
  const heading = element("h2", { id: "question" });
  heading.append(renderContent({ type: "text", value: question.text }));
  const details = element("p", { class: "details", id: "details" });
  details.append(renderContent({ type: "text", value: question.description }));
  return [
    decorate(heading, poll.css.questionTitle),
    question.description
      ? decorate(details, poll.css.questionDescription)
      : undefined,
    scale
      ? element("p", { class: "visually-hidden", id: "scale" }, scale)
      : undefined,
    pictureOf(question, options),
    control,
    element(
      "div",
      { class: "actions" },
      poll.logo
        ? image(pictureUrl(poll.logo, context.hosts.images), "", "logo")
        : null,
      question.required
        ? null
        : decorate(
            button(labels.skip, "secondary", () => advance(undefined, true)),
            poll.css.skipButton
          ),
      decorate(next, poll.css.button)
    ),
  ];
};

const legal = ({ context, labels, poll }: StepOptions) => {
  const { legalName, privacyPolicyUrl } = context.site;
  if (!poll.showLegal) {
    return;
  }
  return element(
    "p",
    { class: "legal" },
    legalName ?? null,
    legalName && privacyPolicyUrl ? " · " : null,
    privacyPolicyUrl ? newTab(privacyPolicyUrl, labels.privacyPolicy) : null
  );
};
export interface FinalActions {
  asksForConsent: boolean;
  close: () => void;
  connect: () => void;
}
/** Thank the visitor, and ask whether the answers may be connected with the visits. */
export const finalStep = (
  options: StepOptions,
  { asksForConsent, close, connect }: FinalActions
) => {
  const { labels, poll } = options;
  const thanks = element("p", { id: "question" });
  thanks.append(renderContent({ type: "text", value: poll.thanks }));
  const closesItself =
    poll.display === "external_link" || poll.display === "full_screen";
  const consent = asksForConsent
    ? [
        element(
          "p",
          {},
          `${labels.consent} `,
          newTab(consentUrl, labels.moreInformation)
        ),
        element(
          "div",
          { class: "actions" },
          button(labels.declineConsent, "secondary", close),
          button(labels.acceptConsent, "primary", () => {
            connect();
            close();
          })
        ),
      ]
    : [];
  const actions =
    asksForConsent || closesItself
      ? consent
      : [
          element(
            "div",
            { class: "actions" },
            decorate(button(labels.close, "primary", close), poll.css.button)
          ),
        ];
  return [thanks, ...actions, legal(options)];
};
