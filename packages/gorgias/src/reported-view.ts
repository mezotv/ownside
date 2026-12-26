import { compact, fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { paths } from "./app.js";
import type { OpenView } from "./app.js";
import { createDialogue, plainHistory } from "./dialogue.js";
import { createId } from "./identifiers.js";
import { describeRequest } from "./orders.js";
import type { OrderRequest } from "./orders.js";
import { promiseReply, promisesWait, withPromise } from "./replies.js";
import type { Promised } from "./replies.js";

const timing = { answer: 1000, choices: 2000, done: 800, question: 2000 };

/** Answer a reported problem at once, and hand over when that does not help. */
export const openReportedView: OpenView = (app, state, signal) => {
  const { portal, texts } = app;
  const reason = fieldsOf(state.reason);
  const action = fieldsOf(reason.action);
  const answer = fieldsOf(action.responseMessageContent);
  const automated = (wasHelpful?: boolean): Fields =>
    compact({ ...answer, showHelpfulPrompt: true, wasHelpful });
  const requestWith = (wasHelpful?: boolean): OrderRequest => ({
    automated: automated(wasHelpful),
    flow: "REPORT_ISSUE",
    fulfillment: fieldsOf(state.fulfillment),
    order: fieldsOf(state.order),
    reason,
  });
  const executionId = createId();
  const dialogue = createDialogue(app, signal);
  let choices: string | undefined;
  let promise: Promised | undefined;

  const count = (event: string) =>
    portal.count(event, executionId, {
      reasonName: reason.reasonKey,
      shopifyOrderId: String(fieldsOf(state.order).id),
    });
  const report = (wasHelpful?: boolean) => {
    app.conversation.notePending();
    app.session.send("automated-response-event", {
      ...describeRequest(app, requestWith(wasHelpful)).flowFields(true),
      capturedMail: app.email,
      currentUrl: window.location.href,
      metadata: {},
    });
  };
  const { content, title } = describeRequest(app, requestWith());
  dialogue.shopper(content);
  count("automated_response_started");
  dialogue.wait(timing.answer, () => {
    dialogue.agent(answer);
    report();
    dialogue.wait(timing.question, () => {
      dialogue.agent(texts.portal("wasThisHelpful"));
      dialogue.wait(
        timing.choices,
        () => {
          choices = dialogue.agent("", {
            actions: [
              { id: "helpful", label: texts.portal("yesCloseMyRequest") },
              { id: "not-helpful", label: texts.portal("noINeedMoreHelp") },
            ],
            local: true,
          });
        },
        false
      );
    });
  });

  const goOffline = (request: OrderRequest) =>
    app.go(paths.offline, {
      flow: "REPORT_ISSUE",
      messages: plainHistory(dialogue),
      origin: { reportIssueReasonKey: reason.reasonKey },
      selfServiceFlow: describeRequest(app, request).flowFields(false),
      subject: { type: "other", value: title },
    });
  const handOver = () => {
    const request = requestWith(false);
    count("automated_response_not_helpful");
    if (!app.availability.online) {
      goOffline(request);
      return;
    }
    dialogue.shopper(texts.portal("noINeedMoreHelp"));
    const send = () => {
      const [first, ...rest] = plainHistory(dialogue);
      const described = describeRequest(app, request);
      app.conversation.notePending();
      app.handOver("pending-report-issue-flow-unsuccessful", {
        botName: app.account.name,
        messageHistory: withPromise(app, [
          { ...first, content: described.content },
          ...rest,
        ]),
        metadata: app.metadata.page({
          capturedMail: app.email,
          chatAvailability: app.availability.state,
          previewMode: false,
          selfServiceFlow: described.flowFields(true),
        }),
      });
    };
    if (promisesWait(app)) {
      promise = promiseReply(app, {
        automated: true,
        dialogue,
        onEmail: () => goOffline(request),
        onReady: send,
      });
      return;
    }
    send();
  };
  return {
    look: "conversation",
    onAction(_message, { id }) {
      if (id === "home") {
        app.home();
        return;
      }
      if (promise?.onAction(id) || !choices) {
        return;
      }
      dialogue.remove(choices);
      choices = undefined;
      if (id === "not-helpful") {
        handOver();
        return;
      }
      report(true);
      dialogue.shopper(texts.portal("yesCloseMyRequest"));
      dialogue.wait(timing.done, () => {
        dialogue.agent(texts.portal("happyToHelp"), {
          actions: [{ id: "home", label: texts.portal("goBack") }],
        });
      });
    },
    onField(_message, value) {
      promise?.onField(value);
    },
    title: "Issue reported",
  };
};
