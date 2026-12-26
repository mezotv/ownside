import type { Fields, Value } from "@ownside/core/values";

import { paths } from "./app.js";
import type { App } from "./app.js";
import type { Router } from "./router.js";

const emailFrame = "require-email-capture-flow";
/** Answers of the service that turn a guided page into a conversation. */
const answers = new Set([
  "article-recommendation-flow-unsuccessful",
  "flow-handover",
  "live-chat-init",
  "report-issue-flow-unsuccessful",
  emailFrame,
]);
const failureId = "handover-failed";
const retryId = "handover:retry";

interface Waiting {
  accepted: (() => void) | undefined;
  data: Fields;
  type: string;
}

/** Give a guided exchange to the service, and open the conversation it answers with. */
export const createHandover = (
  current: () => App,
  router: Router,
  whenConnected: (task: () => void) => void
) => {
  let waiting: Waiting | undefined;
  const transmit = () =>
    whenConnected(() => {
      if (waiting) {
        current().session.send(waiting.type, waiting.data);
      }
    });
  return {
    /** Returns false when the action belongs to the page. */
    onAction(id: string) {
      if (id !== retryId) {
        return false;
      }
      current().chat.messages.remove(failureId);
      transmit();
      return true;
    },
    /** Returns false when the frame has another purpose. */
    onFrame(type: string, data: Value) {
      if (!answers.has(type)) {
        return false;
      }
      const accepted = waiting?.accepted;
      waiting = undefined;
      current().conversation.accept(data, type !== emailFrame);
      if (router.path !== paths.chat) {
        router.replace(paths.chat);
      }
      accepted?.();
      return true;
    },
    onRefused(type: string) {
      if (waiting?.type !== type) {
        return;
      }
      const { chat, texts } = current();
      chat.messages.upsert({
        actions: [{ id: retryId, label: texts.app("clickToRetry") }],
        author: "system",
        content: { type: "text", value: texts.app("messageNotDelivered") },
        id: failureId,
      });
    },
    send(type: string, data: Fields, accepted?: () => void) {
      waiting = { accepted, data, type };
      transmit();
    },
  };
};

export type Handover = ReturnType<typeof createHandover>;
