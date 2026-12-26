import { later } from "@ownside/core/client";
import { fieldsOf, listOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { createBanners } from "./banner.js";
import { idOf, remember, rowsOf } from "./data.js";
import { followAction } from "./handoff.js";
import type { Messenger } from "./messenger.js";
import type { RealtimeHandler } from "./realtime.js";
import type { Services } from "./services.js";
import { refreshCart } from "./shop-cart.js";
import type { createSurveys } from "./survey.js";
import { markTask } from "./tasks-view.js";
import type { createTours } from "./tour.js";
import { createTyping } from "./typing.js";

/** Content types in a NewContent event. */
const contentTypes = { banner: 11, survey: 85 };
const ownDelay = 5000;

export interface IncomingParts {
  banners: ReturnType<typeof createBanners>;
  messenger: Messenger;
  /** Draw what changed outside the open conversation. */
  changed: () => void;
  ping: () => void;
  renew: (conversation: string) => void;
  surveys: ReturnType<typeof createSurveys>;
  tours: ReturnType<typeof createTours>;
}

/** React to events that the service pushes over either connection. */
export const createIncoming = (services: Services, parts: IncomingParts) => {
  const { data, metrics, salesforce, session, signal, sounds } = services;
  const { banners, changed, messenger, ping, renew, surveys, tours } = parts;
  const { thread } = messenger;
  let ownRequest: string | undefined;
  const typing = createTyping(services, { show: thread.setTyping });

  const refetch = (id: string, origin: string) => {
    renew(id);
    void thread.load(id, origin);
  };
  /** Fetch after the visitor's own message at most once in five seconds. */
  const refetchOwn = (id: string, origin: string) => {
    if (ownRequest === undefined) {
      ownRequest = id;
      refetch(id, origin);
      later(signal, ownDelay, () => {
        ownRequest = undefined;
      });
    }
  };
  const newComment = (event: Fields) => {
    const id = idOf(event.conversationId);
    const channels = event.deliveryChannel;
    const web =
      !channels ||
      (textOf(channels) ?? listOf(channels).join(" ")).includes("web");
    if (!id || !web) {
      return;
    }
    data.connection.lastNewCommentReceivedAt = Date.now();
    const origin = data.features.nexus_ably
      ? "Nexus New Comment (Ably)"
      : "Nexus New Comment";
    if (idOf(event.createdByUserId) === idOf(data.user.id)) {
      refetchOwn(id, origin);
    } else {
      typing.finish(id);
      refetch(id, origin);
    }
  };
  const store = (id: string, extra: Fields) => {
    const known = data.conversations.get(id);
    if (known) {
      data.conversations.set(id, { ...known, ...extra });
      if (id === thread.current) {
        thread.draw();
      }
      changed();
    }
  };
  const newContent = async (event: Fields) => {
    const id = idOf(event.entity_id);
    metrics.add(["received_nexus", "new_content"], {
      entity_id: event.entity_id,
      entity_type: event.entity_type,
    });
    if (event.entity_type === contentTypes.banner) {
      const answer = await session.read(`/banners/${id}/fetch`, {
        event_metadata: JSON.stringify(event.event_metadata ?? {}),
      });
      const banner = fieldsOf(answer?.banner);
      if (banner.banner_id) {
        banners.add(banner);
      }
    } else if (event.entity_type === contentTypes.survey) {
      void surveys.start(id);
    }
  };
  const refreshChecklists = async () => {
    const answer = await session.read("/checklists/resolve", {
      checklist_progress_ids: data.checklists.map(
        (checklist) => checklist.checklist_progress_id
      ),
    });
    if (answer) {
      data.checklists = rowsOf(answer.checklists);
      messenger.refresh();
    }
  };

  const handlers = new Map<string, (event: Fields) => void>([
    ["AdminIsTyping", typing.receive],
    [
      "ChecklistTaskCompleted",
      ({ checklist_id: checklist, task_id: task }) => {
        data.checklists = data.checklists.map((item) =>
          idOf(item.id) === idOf(checklist) ? markTask(item, idOf(task)) : item
        );
        messenger.refresh();
      },
    ],
    [
      "ChecklistsResolveHint",
      () => {
        // Many visitors get this hint together, so spread the answers.
        later(signal, Math.random() * ownDelay, () => {
          void refreshChecklists();
        });
      },
    ],
    [
      "ComposerStateChanged",
      ({ composerState, conversationId }) =>
        store(idOf(conversationId), { composer_state: composerState }),
    ],
    [
      "ConversationPartUpdated",
      ({ conversationId }) => {
        if (idOf(conversationId) === thread.current) {
          refetch(thread.current ?? "", "Nexus Conversation part update");
        }
      },
    ],
    [
      "ConversationPartToken",
      (event) => {
        if (event.tokenSequenceIndex === 0) {
          typing.finish(idOf(event.conversationId));
          sounds.notify("operator");
        }
        thread.stream(event);
      },
    ],
    [
      "ConversationSeen",
      ({ conversationId }) => store(idOf(conversationId), { read: true }),
    ],
    [
      "ConversationStateChanged",
      ({ conversation }) => {
        const id = remember(data, conversation);
        store(id, {});
        void salesforce.review([fieldsOf(conversation)]);
      },
    ],
    [
      "ConversationFetchHint",
      ({ conversationId }) =>
        refetch(idOf(conversationId), "Ably ConversationFetchHint"),
    ],
    [
      "ConversationTitleGenerated",
      ({ conversationId, title }) => store(idOf(conversationId), { title }),
    ],
    [
      "FinHandoffToSalesforceInAppMessaging",
      (event) => {
        void salesforce.handOver(event);
      },
    ],
    [
      "MessengerCardUpdated",
      () => {
        if (thread.current && thread.current !== "new") {
          refetch(thread.current, "Nexus Messenger card update");
        }
      },
    ],
    [
      "NewContent",
      (event) => {
        void newContent(event);
      },
    ],
    [
      "PingHint",
      () => {
        later(signal, Math.random() * ownDelay, ping);
      },
    ],
    [
      "QueuePositionUpdated",
      ({ conversationId, queuePositionText }) => {
        if (idOf(conversationId) === thread.current) {
          messenger.setNotice(textOf(queuePositionText) ?? "");
        }
      },
    ],
    ["ShopifyCartUpdated", (event) => refreshCart(services, event)],
    [
      "StartTour",
      ({ tour }) => {
        const id = idOf(fieldsOf(tour).id);
        metrics.add(["received_nexus", "tour"], { tour_id: id });
        void tours.start(id);
      },
    ],
    [
      "UserContentSeenByAdmin",
      ({ conversationId }) => {
        const id = idOf(conversationId);
        const { conversation_parts: known } = data.conversations.get(id) ?? {};
        store(id, {
          conversation_parts: rowsOf(known).map((part) =>
            fieldsOf(part.author).is_self
              ? { ...part, seen_by_admin: "seen" }
              : part
          ),
        });
      },
    ],
  ]);

  const nexus: RealtimeHandler = (name, event) => {
    data.connection.lastMessageType = name;
    data.connection.lastMessageReceivedAt = Date.now();
    if (name === "NewComment") {
      newComment(event);
    } else {
      handlers.get(name)?.(event);
    }
  };
  const ably: RealtimeHandler = (name, event) => {
    if (name === "ClientSideActionRequest") {
      followAction(services, event);
    } else if (name === "NewComment") {
      const id = idOf(event.conversationId);
      if (event.conversation) {
        remember(data, event.conversation);
      }
      const part = fieldsOf(event.conversationPart);
      if (id && part.id) {
        renew(id);
        typing.finish(id);
        thread.receive(id, part, idOf(event.clientAssignedUuid));
        sounds.announce([{ conversation_parts: [part], id }]);
      }
    } else {
      nexus(name, event);
    }
  };
  return { ably, nexus };
};
