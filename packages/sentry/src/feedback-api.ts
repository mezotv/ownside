import type {
  Attachment,
  EventHint,
  Primitive,
  SentryEvent,
} from "./events.js";
import type { Hub } from "./hub.js";

export const feedbackMessages = {
  ERROR_EMPTY_MESSAGE: "Unable to submit feedback with empty message",
  ERROR_FORBIDDEN:
    "Unable to send feedback. This could be because this domain is not in your list of allowed domains.",
  ERROR_GENERIC:
    "Unable to send feedback. This could be because of network issues, or because you are using an ad-blocker.",
  ERROR_NO_CLIENT: "No client setup, cannot send feedback.",
  ERROR_TIMEOUT: "Unable to determine if Feedback was correctly sent.",
};
export type FeedbackError = keyof typeof feedbackMessages;
export type FeedbackMessages = Partial<Record<FeedbackError, string>>;

export interface FeedbackParams {
  message: string;
  name?: string | undefined;
  email?: string | undefined;
  url?: string | undefined;
  source?: string | undefined;
  associatedEventId?: string | undefined;
  tags?: Record<string, Primitive> | undefined;
}
export interface FeedbackHint extends EventHint {
  includeReplay?: boolean;
  attachments?: Attachment[];
  errorMessages?: FeedbackMessages | undefined;
}

/** Send a visitor's message as a feedback event. */
export const captureFeedback = (
  hub: Hub,
  params: FeedbackParams,
  hint: FeedbackHint = {},
  scope = hub.scope
) => {
  const { associatedEventId, email, message, name, source, tags, url } = params;
  const event: SentryEvent = {
    contexts: {
      feedback: {
        associated_event_id: associatedEventId,
        contact_email: email,
        message,
        name,
        source,
        url,
      },
    },
    level: "info",
    tags,
    type: "feedback",
  };
  const client = scope.getClient() ?? hub.client;
  client?.emit("beforeSendFeedback", event, hint);
  return scope.captureEvent(event, hint);
};

const answerLimit = 30_000;
const withReplay: FeedbackHint = { includeReplay: true };
/** Send feedback and wait until Sentry has accepted it. */
export const sendFeedback = (
  hub: Hub,
  params: FeedbackParams,
  hint = withReplay
): Promise<string> => {
  const problem = (code: FeedbackError) =>
    new Error(hint.errorMessages?.[code] ?? feedbackMessages[code]);
  if (!params.message) {
    throw problem("ERROR_EMPTY_MESSAGE");
  }
  const { client } = hub;
  if (!client?.enabled) {
    throw problem("ERROR_NO_CLIENT");
  }
  if (params.tags && Object.keys(params.tags).length > 0) {
    hub.scope.setTags(params.tags);
  }
  const { promise, reject, resolve } = Promise.withResolvers<string>();
  const id = captureFeedback(
    hub,
    { source: "api", url: location.href, ...params },
    hint
  );
  const timer = setTimeout(() => reject(problem("ERROR_TIMEOUT")), answerLimit);
  const unsubscribe = client.on("afterSendEvent", (event, response) => {
    if (event.event_id !== id) {
      return;
    }
    const { statusCode = 0 } = response;
    if (statusCode >= 200 && statusCode < 300) {
      resolve(id);
    } else {
      reject(problem(statusCode === 403 ? "ERROR_FORBIDDEN" : "ERROR_GENERIC"));
    }
  });
  hub.onDispose(() => clearTimeout(timer));
  const answer = async () => {
    try {
      return await promise;
    } finally {
      clearTimeout(timer);
      unsubscribe();
    }
  };
  return answer();
};
