import { later } from "@ownside/core/client";
import { compact, fieldsOf, listOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import type { MessageAction } from "@ownside/widget/chat";

import { paths } from "./app.js";
import type { App, OpenView, View } from "./app.js";
import { createDialogue, plainHistory } from "./dialogue.js";
import type { Dialogue } from "./dialogue.js";
import { emailError, emailField } from "./email.js";
import { createFlowClient } from "./flow-client.js";
import type { FlowAnswer, FlowStart } from "./flow-client.js";
import { labelOf, showItemChoice, showOrderChoice } from "./flow-orders.js";
import { promiseReply, promisesWait, withPromise } from "./replies.js";
import type { Promised } from "./replies.js";

const timing = { handover: 200, message: 2000 };
const filesInOneAnswer = 5;

type Input =
  | { kind: "text-input" }
  | { kind: "attachments-input" }
  | { kind: "buttons"; run: Map<string, () => void> };

interface Steps {
  play?: (answered: FlowAnswer) => void;
}

const readFlow = (state: Fields): FlowStart => ({
  id: textOf(state.id) ?? "",
  label: textOf(state.label) ?? "",
  language: textOf(state.language) ?? "",
  preview: state.preview === true,
});

/** Give the finished exchange to the agents, or keep it while nobody can answer. */
const createHandover = (
  app: App,
  flow: FlowStart,
  dialogue: Dialogue,
  execution: () => string
) => {
  const { account, texts } = app;
  let promise: Promised | undefined;
  let field: string | undefined;
  let workflows: Fields = {};
  const send = (history: Fields[]) => {
    app.conversation.notePending();
    app.handOver("pending-flow-handover", {
      botName: account.name,
      messageHistory: history,
      metadata: app.metadata.page({
        capturedMail: app.email || undefined,
        chatAvailability: app.availability.state,
        isExpectingAiAgentResponse: app.features.assistant(),
        workflows,
      }),
    });
  };
  const goOffline = () => {
    const [first, ...rest] = plainHistory(dialogue);
    const content = fieldsOf(first?.content);
    app.go(paths.offline, {
      closed: workflows.notAutomatable === true,
      flow: "FLOW",
      messages: [
        {
          content: { metadata: { workflows }, text: content.text },
          fromAgent: false,
        },
        ...rest,
      ],
      origin: { id: flow.id },
      subject: { type: "other", value: flow.label },
      workflows,
    });
  };
  /** Shopper lines carry empty details, which the service expects from flows. */
  const history = () =>
    plainHistory(dialogue).map((entry) =>
      entry.fromAgent
        ? entry
        : {
            ...entry,
            content: { metadata: {}, ...fieldsOf(entry.content) },
          }
    );
  const begin = (action: Fields) => {
    workflows = {
      configurationId: flow.id,
      entrypointLabel: flow.label,
      executionId: execution(),
      notAutomatable: action.not_automatable,
      ticketAssigneeTeamId: action.ticket_assignee_team_id,
      ticketAssigneeUserId: action.ticket_assignee_user_id,
      ticketTags: action.ticket_tags,
    };
    if (!app.availability.online && !app.features.assistant()) {
      goOffline();
      return;
    }
    if (promisesWait(app)) {
      promise = promiseReply(app, {
        automated: true,
        dialogue,
        onEmail: goOffline,
        onReady: () => send(history()),
      });
      return;
    }
    const { emailCapture, emailEnforcement } = account.preferences;
    if (
      emailCapture &&
      emailEnforcement !== "optional" &&
      !app.email &&
      !app.features.assistant()
    ) {
      const text = texts.portal("sorryToHearThatEmailRequired");
      dialogue.agent(text, { local: true });
      field = dialogue.agent(
        {
          fieldCaptureTitle: texts.portal("email"),
          fieldCaptureType: "email",
          text,
          type: "field-capture-form",
        },
        { field: emailField(app), local: true }
      );
      app.emailAsked();
      return;
    }
    send(app.email ? history() : withPromise(app, history()));
  };
  return {
    begin,
    get isDone() {
      return textOf(workflows.configurationId) !== undefined;
    },
    onAction: (id: string) => promise?.onAction(id) ?? false,
    onField(value: string) {
      if (promise?.onField(value) || !field) {
        return;
      }
      const error = emailError(app, value);
      if (error) {
        dialogue.update(field, { field: emailField(app, value, error) });
        return;
      }
      dialogue.remove(field);
      field = undefined;
      app.setEmail(value);
      app.emailTaken();
      send([
        ...history(),
        {
          content: {
            capturedValue: value,
            fieldCaptureTitle: texts.portal("email"),
            fieldCaptureType: "email",
            text: texts.portal("sorryToHearThatEmailRequired"),
            type: "field-capture-form",
          },
          fromAgent: true,
        },
      ]);
    },
  };
};

/** Run a scripted flow of the account. */
export const openFlowView: OpenView = (app, state, signal): View => {
  const { chat, texts } = app;
  const flow = readFlow(state);
  const dialogue = createDialogue(app, signal, {});
  let input: Input | undefined;
  let controls: string | undefined;
  let canGoBack = false;
  let onPage = false;
  let retryStep: (() => void) | undefined;
  /** Buttons next to an input for text or files. */
  let extra = new Map<string, () => void>();
  /** Set below, because an answer leads back to the buttons. */
  const steps: Steps = {};

  const client = createFlowClient(app, flow, signal, {
    onAnswer: (answered) => steps.play?.(answered),
    onFailed(retry) {
      chat.messages.setTyping(null);
      const failed = dialogue.agent(texts.app("messageNotDelivered"), {
        ...(retry && {
          actions: [{ id: "retry", label: texts.app("clickToRetry") }],
        }),
        local: true,
      });
      retryStep = () => {
        dialogue.remove(failed);
        chat.messages.setTyping(app.account.name);
        client.retry();
      };
    },
  });
  const handover = createHandover(app, flow, dialogue, () => client.execution);

  const clear = () => {
    if (controls) {
      dialogue.remove(controls);
      controls = undefined;
    }
    input = undefined;
    canGoBack = false;
    onPage = false;
    app.refresh();
  };
  const answer = (event: Fields, content?: Fields | string) => {
    chat.showMessages();
    clear();
    if (content) {
      dialogue.shopper(content);
    }
    chat.messages.setTyping(app.account.name);
    client.send(event);
  };
  const goBack = () => answer({ kind: "go-back" }, texts.portal("goBack"));
  const showButtons = (
    buttons: readonly { label: string; name?: string; run: () => void }[]
  ) => {
    if (controls) {
      dialogue.remove(controls);
    }
    const all = canGoBack
      ? [...buttons, { label: texts.portal("goBack"), run: goBack }]
      : buttons;
    if (all.length === 0) {
      controls = undefined;
      return;
    }
    const run = new Map(all.map((item, index) => [String(index), item.run]));
    const actions: MessageAction[] = all.map(({ label, name }, index) => ({
      id: String(index),
      label,
      ...(name && { name }),
    }));
    controls = dialogue.agent("", { actions, local: true });
    input =
      input?.kind === "buttons" || !input ? { kind: "buttons", run } : input;
    extra = run;
  };

  const signIn = async () => {
    const signedIn = await app.signIn("flow");
    if (signal.aborted || !signedIn?.token) {
      return;
    }
    answer({ id_token: signedIn.token, kind: "shopper-authentication" });
  };
  /** Pages next to the conversation, which the back button leaves. */
  const chooseOrder = (action: Fields) => {
    onPage = true;
    showOrderChoice(app, action, (order) => {
      dialogue.agent(fieldsOf(action.message));
      answer({ id: order.name, kind: "order-selection" }, labelOf(app, order));
    });
  };
  const chooseItems = (action: Fields) => {
    onPage = true;
    showItemChoice(app, action, (items, text) =>
      answer({ items, kind: "order-line-item-selection" }, text)
    );
  };

  const showReset = () =>
    showButtons([{ label: "Reset", run: () => app.go(paths.flow, state) }]);

  /** Carry out one action. */
  const apply = (action: Fields) => {
    switch (textOf(action.kind)) {
      case "choices": {
        showButtons(
          listOf(action.choices)
            .map(fieldsOf)
            .map((choice) => {
              const label = textOf(choice.label) ?? "";
              return {
                label,
                name: `Send "${label}" message`,
                run: () =>
                  answer({ id: choice.event_id, kind: "choices" }, label),
              };
            })
        );
        break;
      }
      case "text-input": {
        input = { kind: "text-input" };
        showButtons([]);
        break;
      }
      case "attachments-input": {
        input = { kind: "attachments-input" };
        dialogue.agent(
          texts.portal("attachUpToFiles", { number: filesInOneAnswer }),
          { local: true }
        );
        showButtons([]);
        break;
      }
      case "shopper-authentication": {
        dialogue.agent(texts.portal("signInToContinue"));
        showButtons([
          {
            label: texts.portal("continueToSignIn"),
            run: () => {
              void signIn();
            },
          },
        ]);
        break;
      }
      case "shopper-authentication-success": {
        client.setToken(textOf(action.access_token) ?? "");
        break;
      }
      case "order-selection": {
        chooseOrder(action);
        break;
      }
      case "order-line-item-selection": {
        chooseItems(action);
        break;
      }
      case "handover": {
        const email = textOf(action.shopper_email);
        if (email) {
          app.setEmail(email);
        }
        later(signal, timing.handover, () => {
          if (flow.preview) {
            app.notify("This would create a ticket");
            showReset();
          } else {
            handover.begin(action);
          }
        });
        break;
      }
      default:
    }
    app.refresh();
  };
  const showMessage = (message: Fields) => {
    const content = fieldsOf(message.content);
    const attachments = listOf(content.attachments)
      .map(fieldsOf)
      .map((file) => ({ ...file, contentType: file.content_type }));
    const shown = content.attachments ? { ...content, attachments } : content;
    if (fieldsOf(message.author).kind === "bot") {
      dialogue.agent(shown);
      return textOf(content.text) ? timing.message : 0;
    }
    dialogue.shopper(shown);
    return 0;
  };
  const finish = ({ actions, canGoBack: back, done }: FlowAnswer) => {
    if (done && back) {
      showButtons([]);
    } else if (done && !actions.some(({ kind }) => kind === "handover")) {
      if (flow.preview) {
        app.notify("This would be an automated interaction");
        showReset();
        return;
      }
      showButtons([{ label: texts.portal("home"), run: app.home }]);
    }
  };
  steps.play = (answered) => {
    chat.messages.setTyping(null);
    ({ canGoBack } = answered);
    const queue = answered.actions.flatMap((action) =>
      action.kind === "messages"
        ? listOf(action.messages)
            .map(fieldsOf)
            .map((message) => () => showMessage(message))
        : [
            () => {
              apply(action);
              return 0;
            },
          ]
    );
    const advance = () => {
      const step = queue.shift();
      if (!step) {
        finish(answered);
        return;
      }
      const delay = step();
      if (delay > 0) {
        dialogue.wait(delay, advance, queue.length > 0);
      } else {
        advance();
      }
    };
    advance();
  };

  dialogue.shopper(flow.label);
  chat.messages.setTyping(app.account.name);
  client.start();
  return {
    get attachments() {
      return input?.kind === "attachments-input";
    },
    look: "conversation",
    onAction(_message, { id }) {
      if (id === "retry") {
        retryStep?.();
      } else if (!handover.onAction(id)) {
        extra.get(id)?.();
      }
    },
    onAttachments(attachments) {
      if (input?.kind !== "attachments-input") {
        return;
      }
      answer(
        {
          attachments: attachments.map(({ contentType, url }) =>
            compact({ content_type: contentType, url })
          ),
          kind: "attachments-input",
        },
        { attachments, type: "attachments" }
      );
    },
    onBack() {
      const leaves = onPage;
      if (leaves) {
        goBack();
      }
      return leaves;
    },
    onField: (_message, value) => handover.onField(value),
    onText(text) {
      if (input?.kind === "text-input") {
        answer({ content: { text }, kind: "text-input" }, text);
      }
    },
    get placeholder() {
      return input?.kind === "text-input" || input?.kind === "attachments-input"
        ? texts.app("inputPlaceholder")
        : undefined;
    },
    title: "Flow",
  };
};
