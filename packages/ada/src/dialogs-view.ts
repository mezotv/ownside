import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";

import { icon } from "./icons.js";
import type { Sheet } from "./sheet-view.js";
import { renderSection } from "./survey-view.js";
import { isComplete, sectionsOf } from "./survey.js";
import type { SurveySettings } from "./survey.js";
import { thumbnailOf } from "./thumbnail.js";
import { action, status } from "./ui.js";
import type { Ui } from "./ui.js";
import { voiceDialog } from "./voice-view.js";

const buttonOf = (
  label: string,
  className: string,
  onClick: () => void,
  disabled = false
) =>
  action(
    { className: `button ${className}`, disabled, focus: className, onClick },
    label
  );

const endDialog = ({ engine, text }: Ui): Sheet => {
  const { ratings, state } = engine;
  const isWaiting = state.pending && !state.live;
  const messageFor = () => {
    if (isWaiting) {
      return text("MESSAGE_IN_LIVE_CHAT_QUEUE");
    }
    return text(
      state.live ? "MESSAGE_IN_LIVE_CHAT" : "END_CHAT_DIALOG_MESSAGE"
    );
  };
  return {
    build: () => [
      element("p", { class: "message-text" }, messageFor()),
      buttonOf(text("END_CHAT_ACTION_LABEL"), "danger", () => {
        ratings.confirm();
      }),
      buttonOf(text("CANCEL"), "plain", ratings.cancel),
    ],
    key: "end",
    label: text("END_CHAT_ACTION_LABEL"),
    signature: messageFor(),
  };
};

const retryDialog = ({ engine, text }: Ui): Sheet => {
  const { handoff } = engine;
  const label = text("RETRY_DIALOG_LABEL");
  return {
    build: () => [
      element("h2", { class: "question" }, label),
      element("p", { class: "message-text" }, text("RETRY_DIALOG_MESSAGE")),
      buttonOf(text("RETRY_OPTION_LABEL"), "primary", () => {
        handoff.retry();
      }),
      buttonOf(text("CANCEL"), "plain", () => handoff.cancelRetry()),
    ],
    dismiss: handoff.dismissRetry,
    key: "retry",
    label,
    signature: "",
  };
};

const failureDialog = ({ engine, text }: Ui): Sheet => {
  const { state } = engine;
  const { handoff } = engine;
  const isBusy = state.queueCancel === "busy";
  const label = text("UNABLE_TO_CONNECT");
  return {
    build: () => [
      element("h2", { class: "question" }, label),
      element("p", { class: "message-text" }, text("AGENT_CONNECTION_FAILED")),
      state.queueCancel === "failed"
        ? element(
            "p",
            { class: "problem shown", role: "alert" },
            text("SOMETHING_WENT_WRONG")
          )
        : undefined,
      buttonOf(
        text(isBusy ? "CANCELLING" : "CANCEL_AND_TRY_AGAIN_LATER"),
        "primary",
        () => handoff.cancel(),
        isBusy
      ),
    ],
    dismiss: handoff.dismissRetry,
    key: "unreachable",
    label,
    signature: state.queueCancel,
  };
};

const uploadDialog = ({ engine, refresh, text }: Ui): Sheet => {
  const { state } = engine;
  const failure = state.uploadFailure;
  const message = failure
    ? text(failure.message.key, failure.message.values)
    : "";
  const close = () => {
    state.uploadFailure = undefined;
    refresh();
  };
  return {
    build: () => [
      element("p", { class: "message-text" }, message),
      failure?.retry
        ? buttonOf(text("RETRY_BUTTON"), "primary", () => {
            close();
            failure.retry?.();
          })
        : undefined,
      buttonOf(text("CLOSE"), failure?.retry ? "plain" : "primary", close),
    ],
    key: "upload",
    label: text("UPLOAD_FAILED"),
    role: "alertdialog",
    signature: message,
  };
};

const surveyForm = (ui: Ui, settings: SurveySettings): Child[] => {
  const { engine, text } = ui;
  const { ratings } = engine;
  const submit = buttonOf(
    text("SUBMIT"),
    "primary",
    () => ratings.submit(),
    !isComplete(settings, ratings.answers)
  );
  const questions = sectionsOf(settings, ratings.answers.score);
  return [
    ...questions.flatMap((name, index) => [
      index > 0 ? element("hr", { class: "line-between" }) : undefined,
      element(
        "div",
        { class: "section" },
        ...renderSection(ui, name, {
          answers: ratings.answers,
          change({ score, ...change }) {
            if (score === undefined) {
              ratings.answer(change);
              submit.disabled = !isComplete(settings, ratings.answers);
            } else {
              ratings.score(score);
            }
          },
          settings,
        })
      ),
    ]),
    engine.state.survey?.failed
      ? element(
          "div",
          { class: "problem shown", role: "alert" },
          text("SOMETHING_WENT_WRONG")
        )
      : undefined,
    submit,
    buttonOf(text("CLOSE"), "plain", ratings.skip),
  ];
};

const surveyDialog = (ui: Ui): Sheet | undefined => {
  const { engine, text } = ui;
  const { ratings, state } = engine;
  const { survey } = state;
  if (!survey || survey.stage === "thanks") {
    return;
  }
  const { answers, settings } = ratings;
  const label = text("RATE_YOUR_CHAT");
  if (!settings) {
    return {
      build: () => [status(text("LOADING"), "detail")],
      dismiss: ratings.dismiss,
      key: "survey",
      label,
      signature: "loading",
    };
  }
  const [first] = sectionsOf(settings, answers.score);
  if (survey.stage === "form" || first === "open_feedback" || !first) {
    // The text of the comment stays out, because its field keeps it.
    const signature = JSON.stringify({
      ...answers,
      comment: "",
      failed: survey.failed,
    });
    return {
      build: () => surveyForm(ui, settings),
      className: "full",
      dismiss: ratings.dismiss,
      keepsShade: true,
      key: "survey-form",
      label,
      signature,
    };
  }
  return {
    build: () => [
      ...renderSection(ui, first, {
        answers,
        change({ score, ...change }) {
          if (score === undefined) {
            survey.stage = "form";
            ratings.answer(change);
          } else {
            ratings.score(score);
          }
        },
        settings,
      }),
      buttonOf(text("SKIP_AND_CLOSE"), "plain", ratings.skip),
    ],
    dismiss: ratings.dismiss,
    key: "survey",
    label,
    signature: "",
  };
};

const filesDialog = ({ engine, refresh, text }: Ui): Sheet => {
  const { files, state } = engine;
  const count = state.attachments.length;
  const label = text("N_ATTACHMENTS", { count });
  const close = () => {
    state.attachmentsShown = false;
    refresh();
  };
  const removal = text(files.rules?.pdf ? "REMOVE_FILE" : "REMOVE_IMAGE");
  return {
    build: () => [
      element(
        "div",
        { class: "sheet-bar" },
        action({
          className: "round back",
          focus: "back",
          icon: "back",
          label: text("BACK"),
          onClick: close,
        }),
        element("h2", {}, label)
      ),
      element(
        "ul",
        { class: "file-list" },
        ...state.attachments.map((item, index) =>
          element(
            "li",
            { "aria-busy": item.url ? undefined : "true" },
            thumbnailOf(item, () =>
              item.preview
                ? element("span", { class: "blank" })
                : icon("document")
            ),
            element(
              "span",
              { class: "attachment-name", dir: "auto" },
              item.name
            ),
            action({
              className: "round",
              // The focus stays at this place of the list.
              focus: `file-${Math.min(index, count - 2)}`,
              icon: "close",
              label: `${removal}: ${item.name}`,
              onClick: () => files.remove(item.id),
            })
          )
        )
      ),
    ],
    dismiss: close,
    key: "files",
    label,
    signature: JSON.stringify(
      state.attachments.map(({ id, url }) => [id, url])
    ),
  };
};

/** The dialog that the state of the chat asks for. */
export const dialogOf = (ui: Ui): Sheet | undefined => {
  const { state } = ui.engine;
  if (state.unreachable) {
    return failureDialog(ui);
  }
  if (state.ending) {
    return endDialog(ui);
  }
  if (state.retry !== undefined) {
    return retryDialog(ui);
  }
  if (state.uploadFailure) {
    return uploadDialog(ui);
  }
  if (state.attachmentsShown && state.attachments.length > 1) {
    return filesDialog(ui);
  }
  return voiceDialog(ui) ?? surveyDialog(ui);
};
