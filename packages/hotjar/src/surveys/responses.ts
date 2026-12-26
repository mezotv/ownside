import { pendingWork } from "@ownside/core/client";
import { request } from "@ownside/core/request";
import { fieldsOf, listOf, parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { isAccepted, plainText } from "../http.js";

/** Send survey answers one after another. Hotjar does not send a failed request again. */
export const createResponses = (
  signal: AbortSignal,
  api: string,
  visitorId: string
) => {
  const work = pendingWork();
  let last: Promise<Fields | undefined> = Promise.resolve({});
  let consent: Promise<boolean> | undefined;

  const post = (url: string, body: Fields) => {
    const previous = last;
    const send = async () => {
      await previous;
      if (signal.aborted) {
        return;
      }
      const { status, text } = await request({
        body: JSON.stringify(body),
        headers: plainText,
        signal,
        url,
      });
      return isAccepted(status) ? fieldsOf(parseFields(text)) : undefined;
    };
    last = send();
    void work.track(
      (async () => {
        await last;
      })()
    );
    return last;
  };
  const readConsent = async () => {
    const { status, text } = await request({
      method: "GET",
      signal,
      url: `${api}/consent?user_id=${visitorId}`,
    });
    const reply = parseFields(text);
    return (
      isAccepted(status) &&
      Boolean(reply?.success) &&
      listOf(reply?.scopes).includes("associate")
    );
  };

  return {
    /** Ask Hotjar once whether the visitor already agreed to connect answers and visits. */
    consented() {
      consent ??= readConsent();
      return consent;
    },
    async grant(responseId: string, message: string) {
      const reply = await post(`${api}/consent/associate`, {
        action: "grant_for_response",
        message,
        response_type: "poll_response",
        response_uuid: responseId,
        user_id: visitorId,
      });
      consent = Promise.resolve(Boolean(reply?.success));
    },
    post,
    settled: work.settled,
  };
};
export type Responses = ReturnType<typeof createResponses>;
