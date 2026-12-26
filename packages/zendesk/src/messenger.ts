import { quietly } from "@ownside/core/async";
import type { Fields } from "@ownside/core/values";

import { createAnalytics } from "./analytics.js";
import { createArticles } from "./articles.js";
import { createCampaigns } from "./campaigns.js";
import { createChannels } from "./channels.js";
import { readApp } from "./config.js";
import type { ZendeskConfig } from "./config.js";
import type { Core, Hooks } from "./core.js";
import { createCustomization } from "./customization.js";
import type { Events } from "./events.js";
import { createExtensions } from "./extensions.js";
import { farewell } from "./faye.js";
import { createHandlers } from "./handlers.js";
import { createIdentity } from "./identity.js";
import { createIncoming } from "./incoming.js";
import { zendeskLabels } from "./labels.js";
import { createLogin } from "./login.js";
import { confirm } from "./menu.js";
import { createMetadata } from "./metadata.js";
import type { ZendeskOptions, ZendeskStorage } from "./options.js";
import { createPanels } from "./panels.js";
import type { Places } from "./placement.js";
import type { Conversation } from "./records.js";
import { createRest } from "./rest.js";
import { createSignals } from "./signals.js";
import { createSound } from "./sound.js";
import {
  createState,
  findConversation,
  newestFirst,
  unreadOf,
  unreadTotal,
} from "./state.js";
import type { Store } from "./store.js";
import { createStreams } from "./streams.js";
import { createTalk } from "./talk.js";
import { createTickets } from "./tickets.js";
import { createView } from "./view.js";
import type { View } from "./view.js";
import { createVisitor } from "./visitor.js";
import type { NewConversation, Visitor } from "./visitor.js";
import { createVoice } from "./voice.js";
import { createWaiting } from "./waiting.js";

export interface MessengerSetup {
  config: ZendeskConfig;
  events: Events;
  hooks: Hooks;
  note: (message: string) => void;
  /** The service told this page to stop. */
  onKill: () => void;
  options: ZendeskOptions;
  signal: AbortSignal;
  startedAt?: number | undefined;
  store: Store;
}
/** Shows a screen as soon as the messenger is open. */
type FirstScreen = () => Promise<void> | void;
export type OpenSource = "campaign" | "launcher" | "page";

/** What the messenger allows before the service described the account. */
const firstApp = {
  ...readApp({}),
  mayCreate: true,
  mayList: true,
  policy: { delay: 15_000, longest: 75_000, multiplier: 2, retries: 5 },
};

/** One running messenger. The signal ends it. */
export const createMessenger = (setup: MessengerSetup) => {
  const { config, events, hooks, note, options, signal, store } = setup;
  const state = createState();
  store.use(config.integrationId, config.remember);
  const repeat = store.readOwn("buid") !== undefined;
  const identity = createIdentity(store, config.integrationId, repeat);
  state.credentials = {
    sessionToken: store.readVisitor("sessionToken"),
    userId: store.readVisitor("appUserId"),
  };
  let app = firstApp;
  let locale = navigator.language.toLowerCase();
  let layer: number | undefined;
  let visible = true;
  let view: View | undefined;
  let visit = new AbortController();
  /** Grows when the visitor asks for another conversation. */
  let turn = 0;
  let count = 0;
  let source: OpenSource = "launcher";
  let formsAsked = false;
  let recover: Core["recovery"] = () => ({
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    logout: () => visitor.end(true),
  });

  const core: Core = {
    analytics: createAnalytics({
      config,
      context: () => {
        const { jwt, viaPage } = state.credentials;
        const unsigned = viaPage ? "seamlessAuth" : "anonymous";
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        return {
          locale,
          userType: jwt ? "JWTAuth" : unsigned,
          multiConvoEnabled: config.many,
          canUserCreateMoreConversations: app.mayCreate,
          canUserSeeConversationList: app.mayList,
        };
      },
      signal,
      startedAt: setup.startedAt,
      store,
    }),
    app: () => app,
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    changed: () => sync(),
    config,
    events,
    hooks,
    identity,
    labels: { ...zendeskLabels, ...options.labels },
    locale: () => locale,
    note,
    options,
    recovery: () => recover(),
    rest: createRest({
      challenge: async (action) =>
        app.captcha && options.captcha
          ? await options.captcha(action, app.captcha)
          : undefined,
      config,
      credentials: () => state.credentials,
      identity,
      onKill: setup.onKill,
      policy: () => app.policy,
      recovery: () => core.recovery(),
      signal,
    }),
    signal,
    state,
    store,
    visit: () => AbortSignal.any([visit.signal, signal]),
  };
  const { analytics } = core;
  const metadata = createMetadata(core);
  const talk = createTalk(core, metadata);
  const sound = createSound(core);
  const streams = createStreams(core);
  const waiting = createWaiting(core);
  const voice = createVoice(core);
  const extensions = createExtensions(core, talk);
  const customization = createCustomization(config, note);
  const tickets = createTickets(core, core.labels.contactTitle);
  const panels = createPanels(core, {
    articles: createArticles(core),
    extensions,
    view: () => view,
  });
  const visitor: Visitor = createVisitor(core, {
    metadata,
    onEnd(replaced) {
      visit.abort(farewell);
      visit = new AbortController();
      count = 0;
      streams.clear();
      waiting.clear();
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      channels.clear();
      view?.setTyping(null);
      if (!replaced) {
        turn += 1;
        view?.close();
        // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
        campaigns.restart();
      }
    },
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    onEvent: (event) => incoming(event),
    onState(line) {
      view?.setProblem(line === "connected" ? "" : core.labels.reconnecting);
    },
  });
  const channels = createChannels(core, visitor);
  const login = createLogin(core, visitor);
  recover = login.recovery;
  const incoming = createIncoming(core, {
    channels,
    metadata,
    panels,
    setTyping: (name) => view?.setTyping(name),
    sound,
    streams,
    talk,
    visitor: () => visitor,
    waiting,
  });
  const sells =
    options.commerceSignals !== false &&
    config.commerce &&
    config.features.commerceAgentSignalsSdk === true &&
    config.features.reduceBlipping !== true &&
    store.analytics;
  const signals = sells ? createSignals(core) : undefined;
  const campaigns = createCampaigns(core, {
    available: () => !state.open && !visitor.exists(),
    facts: () => ({
      dwelledProducts: 0,
      scrollDepth: null,
      sinceCart: null,
      sinceEmptySearch: null,
      ...signals?.facts(),
      repeat,
    }),
  });

  const watches = (conversation: Conversation) =>
    state.open &&
    state.screen === "log" &&
    state.activeId === conversation.id &&
    conversation.complete;
  const tell = () => {
    const next = unreadTotal(state, config.many);
    if (next !== count) {
      count = next;
      events.count(next);
    }
  };
  /** Report what the visitor sees now, then draw it. */
  const sync = () => {
    if (signal.aborted) {
      return;
    }
    tell();
    for (const conversation of state.conversations) {
      const { id, messages } = conversation;
      const seen = state.seen.get(id);
      const watching = watches(conversation);
      if (watching && unreadOf(conversation) > 0) {
        talk.markRead(conversation);
        tell();
      }
      if ((watching || seen !== undefined) && messages.length > (seen ?? 0)) {
        events.messagesShown(id, messages);
        state.seen.set(id, messages.length);
      }
    }
    view?.draw();
  };

  let asked = false;
  /** The second configuration matters once the visitor opens the messenger. */
  const loadApp = async (again = false) => {
    if (asked && !again) {
      return;
    }
    asked = true;
    const { pathname } = new URL(core.rest.service);
    const { data } = await core.rest.once({
      hosted: true,
      path: `${pathname}/v2/integrations/${config.integrationId}/config`,
    });
    app = readApp(data);
    core.changed();
  };
  const announce = (conversation: Conversation) => {
    if (state.open) {
      events.opened(conversation.id, conversation.status);
    }
  };
  const pick = async (id: string | undefined) => {
    const known = findConversation(state, id);
    if (known || id === undefined) {
      return known ?? newestFirst(state.conversations)[0];
    }
    return await visitor.fetchConversation(id);
  };
  /** Show a conversation, and make one first when there is none. */
  const show = async (id?: string, request?: NewConversation) => {
    turn += 1;
    const mine = turn;
    state.failed = false;
    state.screen = "log";
    core.changed();
    try {
      const ready = visitor.prepare(request);
      void quietly(loadApp());
      await ready;
      if (mine !== turn) {
        return;
      }
      const conversation = await pick(id);
      if (!conversation || mine !== turn) {
        return;
      }
      state.activeId = conversation.id;
      visitor.connect();
      announce(conversation);
      if (conversation.complete) {
        core.changed();
      } else {
        await visitor.loadMessages(conversation);
      }
      return conversation;
    } catch {
      if (mine === turn && !signal.aborted) {
        state.failed = true;
        core.changed();
      }
    }
  };
  const askForms = async () => {
    state.screen = "forms";
    core.changed();
    if (!formsAsked) {
      formsAsked = true;
      const list = await tickets.load();
      if (!signal.aborted) {
        view?.setForms(list);
      }
    }
  };
  const showList = () => {
    turn += 1;
    state.activeId = undefined;
    state.screen = "list";
    visitor.connect();
    core.changed();
  };
  const greet = () => {
    turn += 1;
    state.activeId = undefined;
    state.screen = "pre";
    core.changed();
    events.preConversationShown("pre");
    analytics.usage("preConversationShown");
  };
  const mayList = () => config.many && (config.mayList || app.mayList);
  /** Choose what an opened messenger shows first. */
  const enter = async () => {
    // A visitor starts with the language of the moment they opened the messenger.
    if (login.busy) {
      await login.busy;
    }
    if (!state.open || signal.aborted) {
      return;
    }
    const talked = state.conversations.length > 0;
    if (config.forms.enabled) {
      await askForms();
    } else if (state.activeId !== undefined) {
      await show(state.activeId);
    } else if (customization.preConversation && !talked && !visitor.exists()) {
      greet();
    } else if (mayList() && talked) {
      showList();
    } else {
      await show();
    }
  };
  /** Runs as soon as the messenger is open. A plan replaces the first screen. */
  let plan: FirstScreen | undefined;
  const opened = () => {
    state.open = true;
    store.writeOwn("widgetOpen", "true", "sessionStorage");
    campaigns.stop();
    events.emit("open");
    const reported =
      config.launcher.outline === "none" ? "custom launcher" : "launcher";
    analytics.usage("conversationOpened", {
      source: source === "campaign" ? "proactiveMessage" : reported,
    });
    analytics.usage("open", {
      source: source === "campaign" ? "proactiveMessage" : reported,
    });
    if (config.privacyNotice !== undefined) {
      analytics.usage("privacyNoticeShown", {
        privacyNoticeHasLink: config.privacyNotice !== "",
      });
    }
    source = "launcher";
    const first = plan ?? enter;
    plan = undefined;
    core.changed();
    view?.lockPage(true);
    void quietly(Promise.resolve(first()));
  };
  const closed = () => {
    state.open = false;
    store.writeOwn("widgetOpen", undefined, "sessionStorage");
    view?.lockPage(false);
    events.emit("close");
    core.changed();
  };
  /** Open the messenger, with a first screen other than the usual one. */
  const open = (from: OpenSource, first?: FirstScreen) => {
    if (state.open) {
      void quietly(Promise.resolve(first?.()));
      return;
    }
    source = from;
    plan = first;
    view?.open();
    plan = undefined;
  };

  const handlers = createHandlers(core, {
    campaigns,
    channels,
    closed,
    customization,
    enter,
    greet,
    open,
    opened,
    panels,
    refresh: () => {
      void quietly(loadApp(true));
    },
    show,
    showList,
    sound,
    talk,
    tickets,
    view: () => view,
    visitor,
  });
  const openAt = (first: FirstScreen) => open("page", first);
  const place = (places?: Places, done?: () => void) => {
    const was = state.open;
    view?.dispose();
    state.open = false;
    formsAsked = false;
    view = createView(core, {
      campaigns,
      channels,
      customization,
      handlers,
      layer: () => layer,
      ...(places && { places }),
      sound,
      streams,
      voice,
      waiting,
    });
    view.setVisible(visible);
    core.changed();
    done?.();
    if (places || was) {
      view.open();
    }
  };

  /** Continue the conversation of an earlier visit. */
  const restore = async () => {
    const ready = visitor.prepare();
    void quietly(loadApp());
    await ready;
    visitor.connect();
    core.changed();
  };
  signal.addEventListener(
    "abort",
    () => {
      voice.end();
      streams.clear();
      waiting.clear();
      signals?.stop();
      view?.dispose();
      view = undefined;
      state.open = false;
    },
    { once: true }
  );

  const allow = async () =>
    view
      ? await confirm(view.host, core.labels.callConsent, {
          no: core.labels.callDeny,
          yes: core.labels.callAllow,
        })
      : false;
  return {
    analytics,
    call(line: string) {
      open("page");
      void voice.start(allow, line);
    },
    campaigns,
    close: () => view?.close(),
    config,
    core,
    customization,
    extensions,
    async flush() {
      signals?.flush();
      await login.busy;
      await analytics.flush();
    },
    greet,
    hide() {
      visible = false;
      view?.setVisible(false);
      events.emit("hide");
    },
    /** Stop talking to the service. The page views go on, as in Zendesk's script. */
    kill() {
      visit.abort();
      view?.dispose();
      view = undefined;
    },
    login,
    mayCreate: () => config.mayCreate && app.mayCreate,
    metadata,
    navigate(screen: string, id: string | undefined) {
      if (screen === "ConversationList") {
        if (mayList()) {
          openAt(showList);
        }
      } else if (screen === "MostRecentActiveConversation") {
        openAt(async () => {
          const newest = newestFirst(state.conversations).find(
            ({ status }) => status === "active"
          );
          await show(newest?.id);
        });
      } else if (screen === "Conversation" && id) {
        openAt(async () => {
          await show(id);
        });
      } else {
        note(`The messenger has no screen '${screen}'.`);
      }
    },
    open,
    place,
    /** Forget the visitor. Nothing happens while a request is on its way. */
    reset(done: () => void) {
      if (!state.creating) {
        done();
        visitor.end();
        core.changed();
      }
    },
    async saveUser() {
      await quietly(visitor.updateUser(state.userMetadata));
    },
    setLayer(value: number) {
      layer = value;
      view?.setLayer(value);
    },
    setLocale(next: string) {
      if (next !== locale) {
        locale = next;
        void quietly(visitor.updateUser());
        core.changed();
      }
    },
    setStorage(level: ZendeskStorage) {
      store.setLevel(level);
      if (level === "none") {
        view?.close();
        visitor.end();
        signals?.stop();
      } else if (state.open) {
        store.writeOwn("widgetOpen", "true", "sessionStorage");
      }
      store.writeOwn("buid", identity.clientId);
    },
    show,
    showLauncher() {
      visible = true;
      view?.setVisible(true);
      events.emit("show");
    },
    showList,
    /** Begin once the commands of the page ran. */
    start() {
      analytics.pageView();
      analytics.watch(() => campaigns.restart());
      store.enter();
      window.addEventListener("pagehide", store.leave, { signal });
      signals?.start();
      campaigns.load();
      window.addEventListener(
        "storage",
        ({ key, newValue }) => {
          // The visitor signed out in another tab.
          if (
            key?.endsWith(`${config.integrationId}.appUserId`) &&
            !newValue &&
            visitor.exists()
          ) {
            visitor.end();
            core.changed();
          }
        },
        { signal }
      );
      if (visitor.exists()) {
        void quietly(restore());
      }
      if (store.readOwn("widgetOpen", "sessionStorage") === "true") {
        open("page");
      }
    },
    get state() {
      return state;
    },
    talk,
    unread: () => count,
    /** Save names and properties for the visitor of this browser. */
    async updateUser(values: Fields) {
      if (visitor.exists()) {
        await quietly(visitor.updateUser(values));
      } else {
        state.userMetadata = { ...state.userMetadata, ...values };
      }
    },
    get view() {
      return view;
    },
    visitor,
  };
};
export type Messenger = ReturnType<typeof createMessenger>;
