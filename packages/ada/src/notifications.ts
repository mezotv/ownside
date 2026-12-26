import { announcementOf } from "./announcements.js";
import type { Message } from "./messages.js";
import { senderName } from "./state.js";
import type { Context } from "./state.js";

const events = new Set(["agent_arrival", "agent_depart"]);

const isSupported = () => "Notification" in globalThis;

/** Browser notifications for a chat that the visitor does not see. */
export const createNotifications = (context: Context, open: () => void) => {
  const { publish, scope, state } = context;
  const shown = new Set<Notification>();
  scope.add(() => {
    for (const notification of shown) {
      notification.close();
    }
  });
  return {
    get permission() {
      return isSupported() ? Notification.permission : undefined;
    },
    async request() {
      if (!isSupported()) {
        return null;
      }
      return Notification.permission === "default"
        ? await Notification.requestPermission()
        : Notification.permission;
    },
    show(message: Message) {
      const { content, sender } = message;
      const isNews =
        content.type === "presence"
          ? events.has(content.event)
          : sender === "agent";
      const isSeen = state.opened && !document.hidden;
      if (
        !isNews ||
        isSeen ||
        !isSupported() ||
        Notification.permission !== "granted"
      ) {
        return;
      }
      const { agent } = message;
      const title =
        content.type === "presence"
          ? senderName(context, agent)
          : context.labels.text("NEW_AGENT_MESSAGE", {
              agent_name: senderName(context, agent),
            });
      try {
        const notification = new Notification(title, {
          body:
            content.type === "presence"
              ? announcementOf(context, message)
              : message.body,
          ...(agent?.imageUrl && { icon: agent.imageUrl }),
        });
        shown.add(notification);
        notification.addEventListener("close", () =>
          shown.delete(notification)
        );
        notification.addEventListener("click", () => {
          window.focus();
          open();
          publish("ada:web_notification:click", {
            conversation_id: state.conversation,
            message_id: message.id,
          });
          notification.close();
        });
      } catch {
        // Some mobile browsers only show notifications of service workers.
      }
    },
  };
};
export type Notifications = ReturnType<typeof createNotifications>;
