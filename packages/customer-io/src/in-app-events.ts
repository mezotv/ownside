import { fieldsOf, textOf } from "@ownside/analytics-js/values";
import type { Fields } from "@ownside/analytics-js/values";

import type { CustomerIoClient } from "./client.js";
import type { Messaging } from "./in-app/messaging.js";
import type { InAppEvents, InAppMessage } from "./in-app/types.js";

const inAppNames = [
  "in-app:message-opened",
  "in-app:message-dismissed",
  "in-app:message-error",
  "in-app:message-action",
  "in-app:user-jwt-rejected",
  "in-app-inbox:message-opened",
  "in-app-inbox:message-dismissed",
  "in-app-inbox:message-action",
] as const;
export type InAppEventName = (typeof inAppNames)[number];
export interface InAppEventDetail {
  action?: string | undefined;
  actionName?: string | undefined;
  actionValue?: string | undefined;
  deliveryId?: string | null | undefined;
  /** Closes the message that the event is about. */
  message?: { dismiss: () => void };
  messageId?: string | undefined;
  name?: string | undefined;
  reason?: string | undefined;
}
export type InAppListener = (event: CustomEvent<InAppEventDetail>) => void;

const metricEvent = "Report Delivery Event";
const contentEvent = "Report Content Event";
const say = (text: string) =>
  console.error(`[Customer.io In-App Plugin] ${text}`);

/** Only a missing delivery counts for the content. "null" is still reported. */
const isDelivery = (id: string | null | undefined) =>
  id !== undefined && id !== "";
const deliveryOf = (message: InAppMessage) =>
  message.properties?.gist?.campaignId;
/** Messages without a delivery count for the content that they show. */
const contentOf = ({ embedId, properties }: InAppMessage) => {
  const gist = properties?.gist;
  const broadcast = gist?.broadcast;
  const contentId = broadcast
    ? broadcast.broadcastIdInt || broadcast.broadcastId
    : gist?.contentId;
  const templateId = (broadcast ?? gist)?.templateId;
  if (embedId && !(contentId && templateId)) {
    say(`Embedded message ${embedId} has no content and template to report.`);
  } else if (contentId && !templateId) {
    say(`Content ${contentId} has no template, so Customer.io ignores it.`);
  }
  return { contentId, templateId };
};

const reportInbox = (
  { action, actionConfig, message }: InAppEvents["inboxMessageAction"],
  tell: (name: InAppEventName, detail: InAppEventDetail) => void,
  track: (event: string, properties: Fields) => void
) => {
  const { deliveryId, queueId } = message;
  const about = { deliveryId, messageId: queueId };
  const details = {
    actionName: actionConfig?.name,
    actionValue: actionConfig?.action,
  };
  if (action === "opened") {
    tell("in-app-inbox:message-opened", about);
  } else if (action === "dismissed") {
    tell("in-app-inbox:message-dismissed", about);
  } else if (action === "clicked") {
    tell("in-app-inbox:message-action", {
      ...about,
      action: actionConfig?.action,
      name: actionConfig?.name,
      ...details,
    });
  }
  if (!isDelivery(deliveryId)) {
    return;
  }
  if (action === "opened") {
    track(metricEvent, { deliveryId, metric: "opened" });
  }
  const onlyCloses = actionConfig?.behavior === "dismiss" && !actionConfig.name;
  if (action === "clicked" && !onlyCloses) {
    track(metricEvent, { deliveryId, metric: "clicked", ...details });
  }
};

/** Report what happens to messages, and tell the listener of the page. */
export const reportMessages = (
  client: CustomerIoClient,
  { board, session }: Messaging,
  listener: InAppListener | undefined
) => {
  const { events, signal } = session;
  const target = new EventTarget();
  if (listener) {
    for (const name of inAppNames) {
      target.addEventListener(
        name,
        (event) => {
          // SAFETY: This function sends every event of the private target.
          listener(event as CustomEvent<InAppEventDetail>);
        },
        { signal }
      );
    }
  }
  const tell = (name: InAppEventName, detail: InAppEventDetail) =>
    target.dispatchEvent(new CustomEvent(name, { detail }));
  const track = (event: string, properties: Fields) => {
    void client.track(event, properties);
  };
  const trackContent = (
    message: InAppMessage,
    actionType: string,
    details: Fields = {}
  ) => {
    const { contentId, templateId } = contentOf(message);
    if (contentId) {
      track(contentEvent, {
        actionType,
        contentId,
        contentType: "in_app_content",
        templateId,
        ...details,
      });
    }
  };
  const handleOn = ({ instanceId = "" }: InAppMessage) => ({
    dismiss: () => board.close(instanceId),
  });

  events.on("messageError", (message) =>
    tell("in-app:message-error", {
      deliveryId: deliveryOf(message),
      messageId: message.messageId,
    })
  );
  events.on("messageDismissed", (message) => {
    const deliveryId = deliveryOf(message);
    tell("in-app:message-dismissed", {
      deliveryId,
      messageId: message.messageId,
    });
    if (message.dismissReason === "dismissed" && !isDelivery(deliveryId)) {
      trackContent(message, "dismissed_content");
    }
  });
  events.on("messageShown", (message) => {
    const deliveryId = deliveryOf(message);
    tell("in-app:message-opened", {
      deliveryId,
      message: handleOn(message),
      messageId: message.messageId,
    });
    if (isDelivery(deliveryId)) {
      track(metricEvent, { deliveryId, metric: "opened" });
    } else {
      trackContent(message, "viewed_content");
    }
  });
  events.on("messageAction", ({ action, message, name }) => {
    const deliveryId = deliveryOf(message);
    const details = { actionName: name, actionValue: action };
    tell("in-app:message-action", {
      action,
      deliveryId,
      message: handleOn(message),
      messageId: message.messageId,
      name,
      ...details,
    });
    if (action === "gist://close") {
      return;
    }
    if (isDelivery(deliveryId)) {
      track(metricEvent, { deliveryId, metric: "clicked", ...details });
    } else {
      trackContent(message, "clicked_content", details);
    }
  });
  events.on("inboxMessageAction", (detail) => reportInbox(detail, tell, track));
  events.on("eventDispatched", ({ name, payload }) => {
    const event = textOf(payload?.event);
    if (name === "analytics:track" && event) {
      void client.track(
        event,
        fieldsOf(payload?.properties),
        fieldsOf(payload?.options)
      );
    }
  });
};

/** Tell the page about a rejected token, also while the messages still load. */
export const reportRejectedJwt = (
  { session }: Messaging,
  listener: InAppListener | undefined
) => {
  if (listener) {
    session.events.on("userJwtRejected", ({ reason }) =>
      listener(
        new CustomEvent("in-app:user-jwt-rejected", { detail: { reason } })
      )
    );
  }
};
export { say as reportProblem };
