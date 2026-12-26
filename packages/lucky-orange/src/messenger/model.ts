import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";
import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Context } from "../context.js";
import type { Events } from "../events.js";
import type { Presence } from "../presence.js";
import type { Session } from "../session.js";
import type { Visitor } from "../visitor.js";
import { createAway } from "./away.js";
import { createCampaigns, kinds } from "./campaigns.js";
import type { Campaign } from "./campaigns.js";
import { createChat } from "./chat.js";
import { contentOf, countUnread, latestId } from "./conversation.js";
import type { Conversation, Message } from "./conversation.js";
import { createConversations } from "./conversations.js";
import type { Invitation } from "./conversations.js";
import { createMemory } from "./memory.js";
import { officeState } from "./office-hours.js";
import { createPeople } from "./people.js";
import { createDebounce } from "./reading.js";
import { createScreen } from "./screen.js";
import { createService } from "./service.js";
import { createWatch, onChange } from "./watch.js";

const noticeTime = 5000;
const readDelay = 5000;
const mostNotices = 3;

export interface Notice {
  conversation: Conversation;
  message: Message;
}
export interface MessengerParts {
  events: Events;
  /** Without a message server there is no chat, only announcements and surveys. */
  presence: Presence | undefined;
  session: Session;
  typingPreview: boolean;
  visitor: Visitor;
}

/** The page also has the focus while one of its frames has it. */
const isFocused = () => document.hasFocus();

/** Everything that the messenger knows, without how it looks. */
export const createModel = (
  context: Context,
  { events, presence, session, typingPreview, visitor }: MessengerParts
) => {
  const { settings, signal } = context;
  const visitorId = visitor.getVisitorId() ?? "";
  const { changed, watch } = createWatch(signal);
  const memory = createMemory();
  const service = createService(context, visitorId);
  const screen = createScreen(memory, changed);
  const people = createPeople(context, {
    onChange: changed,
    presence,
    service,
  });
  const about = {
    events,
    memory,
    onChange: changed,
    service,
    session,
    visitor,
  };
  const announcements = createCampaigns(context, about, kinds.announcements);
  const surveys = createCampaigns(context, about, kinds.surveys);
  const invites = createCampaigns(context, about, kinds.invites);
  const chatSettings = settings.record("site.chat");
  const launcher = fieldsOf(fieldsOf(chatSettings.styles).launcher);
  const hours = fieldsOf(fieldsOf(chatSettings.advanced).officeHours);
  const wasOpenAtStart = officeState(hours) === "duringHours";
  const away = createAway(context, { onChange: changed, people });
  let notices: Notice[] = [];
  let page: "conversation" | "history" = "conversation";
  let isHidden = Boolean(memory.get("hideLauncher"));
  let profile: Fields = {};
  let isReady = false;

  const forget = (notice: Notice) => {
    notices = notices.filter((known) => known !== notice);
    changed();
  };
  const conversations = createConversations(context, {
    getSessionId: session.getSessionId,
    memory,
    onChange: changed,
    onMessage(conversation, message) {
      const isShown = message.type === "message" && contentOf(message);
      if (screen.name === "launcher" && isShown) {
        const notice = { conversation, message };
        notices = [...notices, notice].slice(-mostNotices);
        later(signal, noticeTime, () => forget(notice));
        changed();
      }
    },
    people,
    presence,
    service,
    visitorId,
  });
  const chat = createChat(context, {
    conversations,
    events,
    presence,
    service,
    visitorId,
  });

  const readActive = () => {
    if (conversations.active && screen.name === "messenger" && isFocused()) {
      void chat.read(conversations.active);
    }
  };
  const readSoon = createDebounce(signal, readDelay, readActive);
  let wasOpen = false;
  /** Nothing is read behind the form that comes before a chat. */
  let hadForm = false;
  const onMessages = onChange<string | undefined>(undefined, () => {
    if (wasOpen && !hadForm) {
      readSoon();
    }
  });
  const onActive = onChange<string | undefined>(undefined, (id) => {
    if (id !== undefined && conversations.active && !hadForm) {
      void chat.read(conversations.active);
    }
  });
  const onVisible = onChange<string>(screen.name, (name) => {
    if (name === "messenger") {
      away.reopen();
      if (conversations.active) {
        void chat.showWindow(conversations.active, true);
      }
    }
  });
  watch(() => {
    const { active } = conversations;
    away.update(active?.status ?? "");
    onVisible(screen.name);
    onActive(active?.id);
    onMessages(active && `${active.id}:${latestId(active)}:${active.revision}`);
    wasOpen = screen.name === "messenger";
    hadForm = away.form !== undefined;
  });

  const unread = (conversation: Conversation) =>
    countUnread(conversation, visitorId);
  const show = (conversation: Conversation) => {
    page = "conversation";
    conversations.select(conversation);
  };
  const isLauncherShown = () => {
    if (!presence || !launcher.active) {
      return false;
    }
    switch (launcher.displayMode) {
      case "available": {
        return people.available().length > 0;
      }
      case "officeHours": {
        return wasOpenAtStart;
      }
      default: {
        return true;
      }
    }
  };
  const isInviteTimely = ({ settings: details }: Campaign) => {
    switch (fieldsOf(details.timing).type) {
      case "userOnline": {
        return people.available().length > 0;
      }
      case "officeHours": {
        return wasOpenAtStart;
      }
      case "notOfficeHours": {
        return !wasOpenAtStart;
      }
      default: {
        return true;
      }
    }
  };
  /** Only one campaign at a time, and none while the window is open. */
  const campaign = () => {
    if (screen.name === "messenger") {
      return;
    }
    const invite = presence && invites.active();
    if (invite && isInviteTimely(invite)) {
      return { item: invite, kind: "invite" as const };
    }
    const announcement = announcements.active();
    if (announcement) {
      return { item: announcement, kind: "announcement" as const };
    }
    const survey = surveys.active();
    return survey && { item: survey, kind: "survey" as const };
  };

  const model = {
    announcements,
    away,
    campaign,
    changed,
    chat,
    chatSettings,
    /** Close the window but keep the button. */
    close() {
      const { active } = conversations;
      if (screen.name === "messenger" && active) {
        void chat.showWindow(active, false);
      }
      screen.set("launcher");
    },
    conversations,
    dismissNotice(notice: Notice) {
      void chat.read(notice.conversation, notice.message.id);
      forget(notice);
    },
    hide(hidden: boolean) {
      isHidden = hidden;
      memory.set("hideLauncher", hidden);
      changed();
    },
    invites,
    get isBlocked() {
      return Boolean(profile.blocked);
    },
    get isHidden() {
      return isHidden;
    },
    isLauncherShown,
    get isReady() {
      return isReady;
    },
    launcher,
    get notices() {
      return campaign() ? [] : notices;
    },
    open(invitation?: Invitation) {
      if (invitation || !conversations.active) {
        show(
          (!invitation &&
            conversations.all().find((item) => unread(item) > 0)) ||
            conversations.prepare(invitation)
        );
      }
      screen.set("messenger");
    },
    openNotice(notice: Notice) {
      void chat.read(notice.conversation, notice.message.id);
      forget(notice);
      show(notice.conversation);
      screen.set("messenger");
    },
    get page() {
      return page;
    },
    people,
    /** The operator looks at the window, so new messages count as read. */
    readActive,
    screen,
    service,
    settings,
    show,
    showHistory() {
      page = "history";
      changed();
    },
    signal,
    async start() {
      if (presence) {
        await conversations.start();
        const reply = await quietly(service.get(`visitors/${visitorId}`));
        if (signal.aborted) {
          return;
        }
        profile = fieldsOf(reply);
        presence.on(
          `visitors/${visitorId}/#`,
          ({ payload, type }, { topic }) => {
            if (topic === `visitors/${visitorId}/events` && type === "update") {
              profile = { ...profile, ...fieldsOf(payload) };
              changed();
            }
          }
        );
      }
      const known = fieldsOf(memory.get("activeConversation"));
      const conversation =
        known.sessionId === session.getSessionId()
          ? conversations.get(textOf(known.id) ?? "")
          : undefined;
      if (conversation) {
        conversations.select(conversation);
      }
      const isOpen = conversation && screen.stored() === "messenger";
      isReady = true;
      screen.set(isOpen ? "messenger" : "launcher");
      changed();
    },
    surveys,
    typingPreview,
    unread,
    unreadCount: () =>
      conversations.all().reduce((sum, item) => sum + unread(item), 0),
    visitor,
    /** One of the details that the server knows, such as `email`. */
    visitorField: (name: string) => {
      let value: Value = profile;
      for (const step of name.split(".")) {
        value = fieldsOf(value)[step];
      }
      return value;
    },
    visitorId,
    watch,
  };
  return model;
};
export type Model = ReturnType<typeof createModel>;
