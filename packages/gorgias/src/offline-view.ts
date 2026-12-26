import { fieldsOf, isFields, listOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { App, OpenView, View } from "./app.js";
import { createDialogue, plainHistory } from "./dialogue.js";
import { emailError, emailField } from "./email.js";

const step = 1600;
const longestSubject = 100;
const subjects = [
  ["trackOrder", "trackOrderShort"],
  ["reportIssue", "reportIssueShort"],
  ["cancelOrder", "cancelOrderShort"],
  ["productQuestion", "productQuestionShort"],
] as const;
/** Pages that already know the order and the request. */
const orderFlows = new Set(["CANCEL", "REPORT_ISSUE", "RETURN"]);

const said = (text: string): Fields => ({ text, type: "text" });

export const describeArticle = (
  app: App,
  query: string,
  article: Fields
): Fields => ({
  articleRecommendation: {
    articleId: article.id,
    articleUrl: article.url,
    chatId: app.account.id,
    conversationId: app.session.conversation,
    query,
    title: article.title,
  },
  flow: "ARTICLE_RECOMMENDATION",
  shopName: app.account.shopName,
  shopType: app.account.shopType,
});

/** The frames that carry a message for later. */
const createSender = (app: App, state: Fields, flow: string) => {
  const { conversation, session } = app;
  const before = listOf(state.messages).map(fieldsOf);
  const originFlow: Fields = { flow, id: null, ...fieldsOf(state.origin) };
  const metadata = () =>
    app.metadata.page({
      capturedMail: app.email,
      chatName: app.account.name,
    });
  const messagesFor = (first: Fields | undefined, history: Fields[]) => {
    if (flow === "FLOW") {
      return [...history, { content: said(app.email), fromAgent: false }];
    }
    const start = fieldsOf(before[0]?.content);
    if (orderFlows.has(flow)) {
      return [{ content: said(textOf(start.text) ?? ""), fromAgent: false }];
    }
    const content = { ...(first ?? said(textOf(start.text) ?? "")) };
    if (flow === "BASIC_LONG_WAIT_TIME" && textOf(start.text)) {
      content.text = `${textOf(start.text)}\n${textOf(content.text) ?? ""}`;
    }
    return [{ content, fromAgent: false }];
  };
  const extra = (subject: Fields | undefined): Fields => {
    if (isFields(state.workflows)) {
      return { workflows: state.workflows };
    }
    if (isFields(state.article)) {
      const query = textOf(subject?.value) ?? "";
      return { selfServiceFlow: describeArticle(app, query, state.article) };
    }
    return isFields(state.selfServiceFlow)
      ? { selfServiceFlow: state.selfServiceFlow }
      : {};
  };
  return {
    more(content: Fields) {
      conversation.notePending();
      session.send("pending-offline-capture-additional-message", {
        message: content,
        metadata: metadata(),
      });
    },
    start(
      first: Fields | undefined,
      history: Fields[],
      subject: Fields | undefined
    ) {
      conversation.notePending();
      session.send("pending-offline-capture-init", {
        contactForm: { originFlow, subject },
        messages: messagesFor(first, history),
        metadata: metadata(),
        ...extra(subject),
      });
    },
  };
};

/** Collect a message and an address while nobody can answer. */
export const openOfflineView: OpenView = (app, state, signal): View => {
  const { texts } = app;
  const flow = textOf(state.flow) ?? "BASIC";
  const sender = createSender(app, state, flow);
  const dialogue = createDialogue(app, signal);
  let subject = isFields(state.subject) ? state.subject : undefined;
  let writing: "extra" | "first" | undefined;
  let first: Fields | undefined;
  let ask: { id: string; kind: "email" | "subject" } | undefined;
  let choices: string | undefined;
  dialogue.restore(state.messages);
  const before = dialogue.history.length;

  const setWriting = (next?: "extra" | "first") => {
    writing = next;
    app.refresh();
  };
  const finish = () => {
    setWriting();
    dialogue.wait(step, () => {
      const automated = fieldsOf(state.automatedResponse);
      if (textOf(automated.text)) {
        dialogue.agent(automated);
      }
      dialogue.agent(texts.app("contactFormEndingMessage"), {
        actions: [{ id: "home", label: texts.portal("home") }],
      });
    });
  };
  const offerEnd = () => {
    choices = dialogue.agent(
      {},
      {
        actions: [{ id: "all", label: texts.app("thatsAll") }],
        id: "end",
        local: true,
      }
    );
  };
  const askMore = () => {
    sender.start(first, plainHistory(dialogue), subject);
    if (state.closed === true || orderFlows.has(flow)) {
      finish();
      return;
    }
    dialogue.agent(texts.app("contactFormAskAdditionalMessage"), {
      local: true,
    });
    offerEnd();
    setWriting("extra");
  };
  const askEmail = () => {
    if (app.email) {
      askMore();
      return;
    }
    dialogue.agent(texts.app("contactFormAskEmail"), { local: true });
    dialogue.wait(step, () => {
      const id = dialogue.agent(
        { type: "field-capture-form" },
        { field: emailField(app), local: true }
      );
      ask = { id, kind: "email" };
      app.emailAsked();
    });
  };
  const askMessage = () => {
    const known = before > 0 && flow !== "BASIC_LONG_WAIT_TIME";
    dialogue.agent(
      said(
        texts.app(
          known
            ? "contactFormSSPUnsuccessfulAskAdditionalMessage"
            : "contactFormAskMessage"
        )
      )
    );
    dialogue.wait(step, () => setWriting("first"), false);
  };
  const askSubject = () => {
    choices = dialogue.agent(texts.app("contactFormAskSubject"), {
      actions: [
        ...subjects.map(([id, key]) => ({ id, label: texts.named(key) })),
        { id: "other", label: texts.portal("other") },
      ],
    });
  };
  const askOtherSubject = () => {
    dialogue.wait(step, () => {
      dialogue.agent(texts.app("contactFormAskSubjectOther"));
      dialogue.wait(step, () => {
        const field = {
          placeholder: texts.named("subject"),
          submitLabel: texts.portal("submit"),
        };
        const id = dialogue.agent(
          { fieldCaptureType: "string", type: "field-capture-form" },
          { field, local: true }
        );
        ask = { id, kind: "subject" };
      });
    });
  };
  const chooseSubject = (type: string, value: string) => {
    subject = { type, value };
    dialogue.shopper(value);
    dialogue.wait(step, askMessage);
  };
  const removeControls = () => {
    if (ask) {
      dialogue.remove(ask.id);
      ask = undefined;
    }
    if (choices === "end") {
      dialogue.remove(choices);
      choices = undefined;
    } else if (choices) {
      dialogue.update(choices, {});
      choices = undefined;
    }
  };

  const begin = () => {
    switch (flow) {
      case "BASIC": {
        dialogue.wait(step, () => {
          dialogue.agent(texts.app("contactFormIntro"));
          dialogue.wait(step, askSubject);
        });
        break;
      }
      case "BASIC_LONG_WAIT_TIME": {
        askSubject();
        break;
      }
      case "BASIC_PREDEFINED_SUBJECT": {
        dialogue.agent(texts.app("contactFormIntro"));
        dialogue.agent(texts.app("contactFormAskSubject"));
        const value = textOf(subject?.value);
        dialogue.shopper(value ?? texts.portal("other"));
        if (value === undefined) {
          askOtherSubject();
        } else {
          dialogue.wait(step, askMessage);
        }
        break;
      }
      case "ARTICLE_RECOMMENDATION": {
        if (before === 1) {
          dialogue.agent(
            texts.app("contactFormSSPUnsuccessfulAskAdditionalMessage")
          );
          dialogue.wait(step, askEmail);
        } else {
          askMessage();
        }
        break;
      }
      case "FLOW": {
        if (state.closed === true) {
          askEmail();
        } else {
          askMessage();
        }
        break;
      }
      default: {
        // An order request is complete, so only the address can be missing.
        askEmail();
      }
    }
  };
  const write = (content: Fields) => {
    if (!writing) {
      return;
    }
    dialogue.shopper(content);
    if (writing === "first") {
      first = content;
      setWriting();
      dialogue.wait(step, askEmail);
      return;
    }
    // The question stands above, so only its button moves to the end.
    removeControls();
    offerEnd();
    sender.more(content);
  };
  const act = (id: string) => {
    if (id === "home") {
      app.home();
      return;
    }
    removeControls();
    if (id === "all") {
      dialogue.shopper(texts.app("thatsAll"));
      finish();
    } else if (id === "other") {
      dialogue.shopper(texts.portal("other"));
      askOtherSubject();
    }
    const chosen = subjects.find(([type]) => type === id);
    if (chosen) {
      chooseSubject(chosen[0], texts.named(chosen[1]));
    }
  };
  const answer = (value: string) => {
    if (ask?.kind === "subject") {
      if (value) {
        removeControls();
        chooseSubject("other", value.slice(0, longestSubject));
      }
      return;
    }
    if (!ask) {
      return;
    }
    const error = emailError(app, value);
    if (error) {
      dialogue.update(ask.id, { field: emailField(app, value, error) });
      return;
    }
    removeControls();
    app.setEmail(value);
    app.emailTaken();
    dialogue.shopper(value, { local: true });
    askMore();
  };
  begin();
  return {
    attachments: true,
    look: "conversation",
    onAction: (_message, { id }) => act(id),
    onAttachments: (attachments) => write({ attachments, text: "" }),
    onField: (_message, value) => answer(value),
    onText: (text) => write(said(text)),
    get placeholder() {
      return writing ? texts.app("inputPlaceholder") : undefined;
    },
    title: texts.portal("sendUsAMessage"),
  };
};
