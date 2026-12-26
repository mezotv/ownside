import { textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { paths } from "./app.js";
import type { OpenView } from "./app.js";
import { textContent } from "./content.js";
import { createDialogue, plainHistory } from "./dialogue.js";
import { createId } from "./identifiers.js";
import { describeArticle } from "./offline-view.js";
import { promiseReply, promisesWait, withPromise } from "./replies.js";
import type { Promised } from "./replies.js";
import { say } from "./sending.js";

const timing = { answer: 1600, choices: 2400, done: 800, question: 1200 };

/** Answer the first question with a help article, and hand over when it does not help. */
export const openArticleView: OpenView = (app, state, signal) => {
  const { portal, texts } = app;
  const { conversation: conversationId } = app.session;
  const dialogue = createDialogue(app, signal);
  const executionId = createId();
  let query = textOf(state.query) ?? "";
  let article: Fields | undefined;
  let choices: string | undefined;
  let promise: Promised | undefined;

  const notFound = () => {
    if (app.availability.online) {
      say(app, { messageSource: "article-recommendation", text: query });
      return;
    }
    app.go(paths.offline, {
      flow: "ARTICLE_RECOMMENDATION",
      messages: [{ content: { text: query }, fromAgent: false }],
      subject: { type: "other", value: query },
    });
  };
  const search = async (text: string) => {
    query = text;
    dialogue.shopper(text);
    app.chat.messages.setTyping(app.account.name);
    const found = await portal.findArticle(text, conversationId);
    if (signal.aborted) {
      return;
    }
    if (!found) {
      app.chat.messages.setTyping(null);
      notFound();
      return;
    }
    article = found;
    portal.reportArticle(
      "article-recommendation-started",
      found,
      text,
      conversationId
    );
    portal.count("article_recommendation_started", executionId);
    dialogue.wait(timing.answer, () => {
      dialogue.agent(texts.portal("articleThatMayHelp"));
      dialogue.agent(found);
      dialogue.wait(timing.question, () => {
        dialogue.agent(texts.portal("wasThisRelevant"));
        dialogue.wait(
          timing.choices,
          () => {
            choices = dialogue.agent("", {
              actions: [
                { id: "helpful", label: texts.portal("yesThankYou") },
                { id: "not-helpful", label: texts.portal("noINeedMoreHelp") },
              ],
              local: true,
            });
          },
          false
        );
      });
    });
  };
  const reportRefusal = (found: Fields) =>
    portal.reportArticle(
      "article-recommendation-not-helpful",
      found,
      query,
      conversationId
    );
  const goOffline = (found: Fields) =>
    app.go(paths.offline, {
      article: found,
      flow: "ARTICLE_RECOMMENDATION",
      messages: plainHistory(dialogue),
      subject: { type: "other", value: query },
    });
  const handOver = (found: Fields) => {
    portal.count("article_recommendation_not_helpful", executionId);
    if (!app.availability.online) {
      reportRefusal(found);
      goOffline(found);
      return;
    }
    dialogue.shopper(texts.portal("noINeedMoreHelp"));
    const send = () => {
      app.conversation.notePending();
      app.handOver(
        "pending-article-recommendation-flow-unsuccessful",
        {
          botName: app.account.name,
          messageHistory: withPromise(app, plainHistory(dialogue)),
          metadata: app.metadata.page({
            capturedMail: app.email,
            chatAvailability: app.availability.state,
            previewMode: false,
            selfServiceFlow: describeArticle(app, query, found),
          }),
        },
        () => reportRefusal(found)
      );
    };
    if (promisesWait(app)) {
      promise = promiseReply(app, {
        automated: true,
        dialogue,
        onEmail: () => goOffline(found),
        onReady: send,
      });
      return;
    }
    send();
  };
  if (query) {
    void search(query);
  }
  return {
    look: "conversation",
    onAction(_message, { id }) {
      if (id === "home") {
        app.home();
        return;
      }
      if (promise?.onAction(id)) {
        return;
      }
      if (!choices || !article) {
        return;
      }
      dialogue.remove(choices);
      choices = undefined;
      if (id === "helpful") {
        portal.reportArticle(
          "article-recommendation-helpful",
          article,
          query,
          conversationId
        );
        dialogue.shopper(texts.portal("yesThankYou"));
        dialogue.wait(timing.done, () => {
          dialogue.agent(texts.portal("happyToHelp"), {
            actions: [{ id: "home", label: texts.portal("home") }],
          });
        });
        return;
      }
      handOver(article);
    },
    onField(_message, value) {
      promise?.onField(value);
    },
    onText(text) {
      if (query) {
        say(app, textContent(text));
      } else {
        void search(text);
        app.refresh();
      }
    },
    get placeholder() {
      return query
        ? undefined
        : texts.portal("articleRecommendationInputPlaceholder");
    },
    title: "Help articles",
  };
};
