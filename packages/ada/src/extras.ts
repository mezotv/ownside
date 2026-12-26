import { fieldsOf, textOf } from "@ownside/core/values";

import type { Message } from "./messages.js";
import type { Context, Notice } from "./state.js";

const serviceId = /^[\da-f]{24}$/iu;
const fileName = "transcript.txt";
const releaseDelay = 1000;

const save = (text: string, context: Context) => {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const link = document.createElement("a");
  link.download = fileName;
  link.href = url;
  link.click();
  context.scope.timeout(() => URL.revokeObjectURL(url), releaseDelay);
};

/** Ratings of single answers, transcripts and short notices. */
export const createExtras = (context: Context) => {
  const { changed, session, state, wire } = context;
  const notify = (toast?: Notice) => {
    state.toast = toast;
    changed();
  };
  const path = (kind: string) =>
    `chatters/${encodeURIComponent(session.current?.token ?? "")}/transcript/${kind}/`;
  let isMailing = false;
  return {
    closeToast: () => notify(),
    /** Save the conversation as a text file. */
    async download() {
      const answer = await wire.call(path("txt"), {
        query: { remove_summary: "true" },
      });
      if (!answer.ok) {
        notify({ key: "SOMETHING_WENT_WRONG" });
        return;
      }
      const text = textOf(answer.body);
      save(text ?? JSON.stringify(answer.body), context);
      notify();
    },
    async email(address: string) {
      if (isMailing) {
        return false;
      }
      isMailing = true;
      const answer = await wire.call(path("email"), {
        json: { email: address },
        keepalive: true,
        method: "POST",
      });
      isMailing = false;
      notify({
        key: answer.ok ? "TRANSCRIPT_SENT" : "SOMETHING_WENT_WRONG",
      });
      return answer.ok;
    },
    /** Say whether an answer helped. One answer can be rated once. */
    async review(message: Message, helpful: boolean) {
      const { id, key } = message;
      const conversation = message.conversation ?? state.conversation ?? "";
      if (
        state.reviews.has(key) ||
        !serviceId.test(id) ||
        !serviceId.test(conversation)
      ) {
        return;
      }
      const review = helpful ? 1 : 0;
      state.reviews.set(key, review);
      changed();
      const answer = await wire.call(
        `message/review/${encodeURIComponent(conversation)}/`,
        {
          // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
          json: {
            type: "review",
            review,
            response_message_id: id,
            by: session.current?.token ?? "",
          },
          method: "POST",
        }
      );
      if (!answer.ok || fieldsOf(answer.body).error) {
        state.reviews.delete(key);
        changed();
      }
    },
  };
};
export type Extras = ReturnType<typeof createExtras>;
