import { quietly } from "@ownside/core/async";

import type { Handlers } from "./actions.js";
import type { Campaigns } from "./campaigns.js";
import type { Channels } from "./channels.js";
import type { Core } from "./core.js";
import type { Customization } from "./customization.js";
import { confirm } from "./menu.js";
import type { Panels } from "./panels.js";
import type { Action, Conversation, Message } from "./records.js";
import type { Sound } from "./sound.js";
import { activeOf, newestFirst } from "./state.js";
import type { Talk } from "./talk.js";
import type { TicketForm, Tickets } from "./tickets.js";
import type { View } from "./view.js";
import type { NewConversation, Visitor } from "./visitor.js";

export interface HandlerParts {
  campaigns: Campaigns;
  channels: Channels;
  closed: () => void;
  customization: Customization;
  enter: () => Promise<void>;
  greet: () => void;
  /** Read again what the service says about the account. */
  refresh: () => void;
  open: (source: "campaign", first: () => Promise<void>) => void;
  opened: () => void;
  panels: Panels;
  show: (
    id?: string,
    request?: NewConversation
  ) => Promise<Conversation | undefined>;
  showList: () => void;
  sound: Sound;
  talk: Talk;
  tickets: Tickets;
  view: () => View | undefined;
  visitor: Visitor;
}
const servicePath = "/api/services/end_user_connector/conversations";
const transcriptName = "Message-history.txt";

const saveFile = (text: string, name: string) => {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
const fileNameOf = (headers: Headers) => {
  const encoded = /filename\*=UTF-8''(?<name>[^;]+)/iu.exec(
    headers.get("content-disposition") ?? ""
  )?.groups?.name;
  try {
    return encoded ? decodeURIComponent(encoded) : transcriptName;
  } catch {
    return transcriptName;
  }
};
const describeForm = (kind: string, form: TicketForm) => ({
  formType: kind,
  ...(form.id !== undefined && { id: form.id, name: form.name }),
});

/** Turn what the visitor does into requests and events. */
export const createHandlers = (core: Core, parts: HandlerParts): Handlers => {
  const { analytics, config, events, labels, rest, state } = core;
  const { campaigns, channels, customization, panels } = parts;
  const { show, talk, tickets, view, visitor } = parts;
  /** The campaign whose first answer is still to be reported. */
  let answering: { id: string; version: number } | undefined;
  let loadingEarlier = false;
  let loadingList = false;

  const confirmAnswer = () => {
    if (answering) {
      analytics.campaign("replied_to", answering.id, answering.version);
      answering = undefined;
    }
  };
  const send = async (text: string, files: readonly File[]) => {
    confirmAnswer();
    let conversation = activeOf(state);
    if (!conversation) {
      const starts = files.length === 0 && state.screen === "pre";
      conversation = await show(
        undefined,
        starts ? { ...state.planned, message: { text } } : state.planned
      );
      state.planned = undefined;
      if (starts || !conversation) {
        return;
      }
    }
    const [first, ...others] = files;
    if (first) {
      await talk.upload(conversation, first, { text });
      for (const file of others) {
        // oxlint-disable-next-line no-await-in-loop -- The files keep their order.
        await talk.upload(conversation, file);
      }
    } else {
      await talk.send(conversation, {
        metadata: {},
        text,
        type: "text",
      });
    }
  };
  const act = (message: Message, action: Action) => {
    const conversation = activeOf(state);
    if (!conversation) {
      return;
    }
    const { id, label, payload, type } = action;
    if (type === "reply") {
      confirmAnswer();
      void quietly(
        talk.send(
          conversation,
          {
            metadata: message.metadata,
            text: label,
            type: "text",
            ...(payload !== undefined && { payload }),
          },
          "quickReply"
        )
      );
    } else if (type === "postback") {
      events.emit(
        "postbackButtonClicked",
        // oxlint-disable-next-line sort-keys -- Page code reads the fields in this order.
        {
          conversation: { id: conversation.id },
          actionName: label,
        }
      );
      void quietly(talk.postback(conversation.id, id));
    } else if (type === "webview") {
      panels.panel(conversation, message.id, action, "click");
    }
  };
  const download = async (id: string) => {
    const { headers, text } = await rest.send({
      accept: "text/plain",
      hosted: true,
      path: `${servicePath}/${id}/transcript/download`,
      query: { message_count: "500" },
    });
    saveFile(text, fileNameOf(headers));
    analytics.usage("conversationTranscriptDownloaded");
  };
  const conclude = async (id: string) => {
    const host = view()?.host;
    analytics.usage("endConversationButtonClicked");
    const agreed =
      host &&
      (await confirm(host, labels.endQuestion, {
        no: labels.cancel,
        yes: labels.endConversation,
      }));
    if (agreed) {
      await rest.send({
        body: { reason: "END_USER_END_SESSION" },
        hosted: true,
        method: "POST",
        path: `${servicePath}/${id}/conclude`,
      });
      analytics.usage("conversationEndedByUser");
    }
  };
  const report = (message: string) => () => view()?.setProblem(message);

  return {
    onAction: act,
    onAnswer(form, answers) {
      const conversation = activeOf(state);
      if (conversation) {
        void quietly(talk.sendForm(conversation, form, answers));
      }
    },
    onArticle: (id, locale) => {
      void panels.article(id, locale);
    },
    onBack() {
      if (state.conversations.length && config.many) {
        parts.showList();
      } else {
        void show();
      }
    },
    onChannel(channel) {
      parts.refresh();
      view()?.showChannel(channel);
    },
    onClose: parts.closed,
    onConclude() {
      if (state.activeId) {
        void quietly(conclude(state.activeId), report(labels.failed));
      }
    },
    onCreate() {
      events.emit("newConversationButtonClicked", {
        newConversationSource: "CONVERSATION_LIST",
      });
      analytics.usage("newConversationButtonClicked");
      if (customization.preConversation) {
        parts.greet();
        return;
      }
      void quietly(
        (async () => {
          const { id } = await visitor.start();
          await show(id);
        })(),
        report(labels.failed)
      );
    },
    onDismissOffer: campaigns.dismiss,
    onEarlier(conversation) {
      const [first] = conversation.messages;
      if (first && !loadingEarlier) {
        loadingEarlier = true;
        void (async () => {
          await quietly(visitor.loadMessages(conversation, first.received));
          loadingEarlier = false;
        })();
      }
    },
    onForm(form) {
      events.emit("formShown", describeForm(config.forms.kind, form));
      analytics.usage("formOpened", { source: config.forms.kind });
    },
    onMoreConversations() {
      if (!loadingList) {
        loadingList = true;
        void (async () => {
          await quietly(visitor.fetchPage(state.conversations.length));
          loadingList = false;
          core.changed();
        })();
      }
    },
    onOffer(id) {
      const { active } = campaigns;
      if (!active) {
        return;
      }
      const { signed, version } = active;
      const details = { id: active.id, version };
      // oxlint-disable-next-line sort-keys -- Page code reads the fields in this order.
      events.emit("proactiveMessageClicked", {
        proactiveMessageId: id,
        campaignId: active.id,
      });
      analytics.campaign("opened", details.id, version);
      campaigns.dismiss();
      answering = details;
      parts.open("campaign", async () => {
        const [newest] = newestFirst(state.conversations);
        if (newest) {
          await show(newest.id);
          await quietly(talk.referral(newest.id, signed));
        } else {
          await show(undefined, { intent: "proactiveMessaging", signed });
        }
      });
    },
    onOpen() {
      if (state.open) {
        void parts.enter();
      } else {
        parts.opened();
      }
    },
    onPrivacy: () => analytics.usage("privacyNoticeClicked"),
    onRetry(message) {
      const conversation = activeOf(state);
      if (conversation) {
        void quietly(talk.retry(conversation, message));
      }
    },
    onSelect(id) {
      events.emit("conversationClicked", { conversation: { id } });
      void show(id);
    },
    onSend(text, files) {
      if (text.trim() || files.length) {
        void quietly(send(text, files));
      }
    },
    onSources(message) {
      events.emit("sourcesOpened");
      analytics.usage("messageSourceClicked");
      view()?.showSources(message, () => {
        events.emit("sourcesClosed");
      });
    },
    async onTicket(form, answers) {
      try {
        await tickets.submit(form, answers);
      } catch (error) {
        analytics.usage("formSubmissionFailed");
        throw error;
      }
      events.emit("formSubmitted", describeForm(config.forms.kind, form));
      analytics.usage("formSubmitted", { source: config.forms.kind });
    },
    onTranscript() {
      if (state.activeId) {
        void quietly(download(state.activeId), report(labels.failed));
      }
    },
    onTyping() {
      if (state.activeId) {
        talk.typing(state.activeId);
      }
    },
    onUnlink: (type) => {
      void quietly(channels.unlink(type), report(labels.channelFailed));
    },
    onUpload: tickets.upload,
  };
};
