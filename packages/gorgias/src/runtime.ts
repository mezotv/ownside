import { every, later } from "@ownside/core/client";
import { fieldsOf, compact } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import type { Chat } from "@ownside/widget/chat";

import { createSettings, loadConfiguration } from "./account-source.js";
import { paths } from "./app.js";
import type { App, View } from "./app.js";
import {
  colorBubbles,
  launcherTextOf,
  openWidget,
  placeWidget,
} from "./appearance.js";
import { conversationTime } from "./assistant-state.js";
import { createAssistant } from "./assistant.js";
import { createAvailability } from "./availability.js";
import type { Availability } from "./availability.js";
import { createCampaigns } from "./campaigns.js";
import type { Campaigns } from "./campaigns.js";
import { readAccount } from "./config.js";
import type { Account } from "./config.js";
import { createConversation } from "./conversation.js";
import type { Conversation } from "./conversation.js";
import { createConvertDatabase } from "./convert-database.js";
import { createDock } from "./dock.js";
import type { Dock } from "./dock.js";
import { createEngagement } from "./engagement.js";
import type { Events } from "./events.js";
import { createFeatures, onConvert } from "./features.js";
import { createHandover } from "./handover.js";
import type { Handover } from "./handover.js";
import { createHeader, describeClosing, describeStatus } from "./header.js";
import { createHttp } from "./http.js";
import { createIdentity } from "./identity.js";
import { createKeptSession } from "./kept-session.js";
import type { KeptSession } from "./kept-session.js";
import { createLeader } from "./leader.js";
import { createMetadata } from "./metadata.js";
import { createNotices } from "./notices.js";
import type { GorgiasOptions } from "./options.js";
import { createPageProduct } from "./page-product.js";
import { createPortal } from "./portal.js";
import { createPrivacyNotice } from "./privacy-notice.js";
import { createPrivacy } from "./privacy.js";
import { createProducts } from "./products.js";
import { createRouter } from "./router.js";
import { createSight } from "./seen.js";
import { say } from "./sending.js";
import { createSession } from "./session.js";
import type { Session } from "./session.js";
import { createSharedDetails, sharedNames } from "./shared-details.js";
import { openSignIn, openSignOut } from "./sign-in.js";
import type { SignedIn, SignInMode } from "./sign-in.js";
import { createSound } from "./sound.js";
import { createStarters } from "./starters.js";
import type { Starters } from "./starters.js";
import { createStorage, keys } from "./storage.js";
import { createStoreData } from "./store-data.js";
import { createStorefront } from "./storefront.js";
import type { Storefront } from "./storefront.js";
import { chooseLanguage, createTexts } from "./texts.js";
import { createTracking } from "./tracking.js";
import { uploadFiles } from "./uploads.js";
import { patience, startVisit } from "./visit.js";
import { createVisitorEmail } from "./visitor-email.js";
import { awaitsAnswer, createWindowRules } from "./window-rules.js";
import type { WindowRules } from "./window-rules.js";

const focusDelay = 550;
const minute = 60_000;
const messageLists = new Set([
  "conversation-history",
  "synchronize-recent-messages",
]);
/** Pages that ask for an address before the visitor can write again. */
const asking = new Set<string>([paths.chat, paths.email]);
/** Pages that carry the line about privacy below the input. */
const noticed = new Set<string>([paths.chat, paths.home]);
/** Addresses of a store that filled in its template without a customer. */
const placeholderCustomer = /current_user/u;

/** Run work once the live connection exists. Named work replaces its predecessor. */
const createWaitingList = (isConnected: () => boolean) => {
  const tasks = new Map<string, () => void>();
  let count = 0;
  return {
    add(task: () => void, name?: string) {
      if (isConnected()) {
        task();
        return;
      }
      count += 1;
      tasks.set(name ?? `task-${count}`, task);
    },
    run() {
      const waiting = [...tasks.values()];
      tasks.clear();
      for (const task of waiting) {
        task();
      }
    },
  };
};

/** Parts of a chat that call each other in both directions. */
interface Parts {
  app: App;
  availability: Availability;
  campaigns: Campaigns;
  chat: Chat;
  conversation: Conversation;
  dock: Dock;
  handover: Handover;
  kept: KeptSession;
  header: Pick<ReturnType<typeof createHeader>, "draw">;
  open: () => void;
  place: () => void;
  showLauncher: () => void;
  privacyNotice: ReturnType<typeof createPrivacyNotice>;
  rules: WindowRules;
  session: Session;
  starters: Starters;
  storefront: Storefront;
}

const startApp = async (
  { account, bundleUrl }: { account: Account; bundleUrl: string | undefined },
  options: GorgiasOptions,
  events: Events,
  signal: AbortSignal
) => {
  // SAFETY: Each part is added below, before anything can call the others.
  const parts = {} as Parts;
  const http = createHttp(signal);
  const settings = createSettings(account, options);
  const texts = createTexts(account, chooseLanguage(account, options.language));
  await texts.load(http);
  if (signal.aborted) {
    return;
  }

  const privacy = createPrivacy(
    account,
    () => {
      parts.kept.settle();
      parts.campaigns.forgetCustomer();
      parts.app.refresh();
    },
    signal
  );
  const kept = createKeptSession(privacy);
  kept.settle();
  parts.kept = kept;
  const shared = account.flag("chat-shopper-data-backend-storage")
    ? createSharedDetails(
        (type, data) => parts.session.send(type, data),
        signal
      )
    : undefined;
  const isPrivate = () => !privacy.preferences;
  if (shared) {
    const local = createStorage(signal, isPrivate);
    for (const name of sharedNames) {
      local.remove(name);
    }
  }
  const storage = createStorage(signal, isPrivate, shared);
  const database = createConvertDatabase(signal, isPrivate);
  storage.set(keys.version, "1");
  storage.set(keys.language, texts.language);
  const given = createFeatures(account, options, settings);
  const features = {
    ...given,
    measures: () => privacy.analytics,
    sales: () => privacy.tracking && given.sales(),
    tracks: () => privacy.tracking,
    withdrawn: () => privacy.isWithdrawn,
  };
  const identity = createIdentity(account, storage);
  const portal = createPortal({
    account,
    http,
    storage,
    texts,
  });
  const waiting = createWaitingList(() => parts.session.connected);
  const whenConnected = waiting.add;
  const track = createTracking({
    account,
    bundleUrl,
    conversation: () => parts.session.conversation,
    events,
    features,
    guest: identity.guestId,
    layout: () => {
      if (parts.chat.isOpen && !parts.dock.isSheet) {
        return "regular";
      }
      return parts.dock.isWanted ? "docked" : undefined;
    },
    settings,
    storage,
  });
  const email = createVisitorEmail({
    account,
    session: () => parts.session,
    signal,
    storage,
    track,
    whenConnected,
  });
  const play = createSound(signal);
  let offered = false;
  let wasOnline = false;

  const current = () => parts.app;
  const assistant = createAssistant(current, createLeader(signal), signal);
  let entered = false;
  let resuming = false;
  /** The window was open once, so its header follows the cart. */
  let rendered = false;
  const markSeen = () => {
    // Reopening the chat returns the focus that the input had before.
    const isNew = !(resuming && entered);
    entered = true;
    if (
      isNew &&
      parts.chat.isOpen &&
      !parts.dock.isSheet &&
      parts.app.path === paths.chat &&
      (parts.availability.online || features.assistant())
    ) {
      parts.conversation.markSeen();
    }
  };
  let cancelFocus: (() => void) | undefined;
  /** The visitor wrote something, but a question took the input away. */
  let awaitsInput = false;
  /** The conversation is open and takes text now. */
  let offersInput = false;
  /** Put the visitor in the input of the conversation once the page settled. */
  const focusInput = (isAfterSending = false) => {
    cancelFocus?.();
    cancelFocus = later(signal, focusDelay, () => {
      if (parts.chat.isOpen && offersInput) {
        resuming = true;
        parts.chat.composer.focus();
        resuming = false;
      } else {
        // Other pages have an input of their own.
        awaitsInput = isAfterSending && asking.has(parts.app.path);
      }
    });
  };
  const isRecent = (name: string) =>
    Date.now() - Date.parse(storage.get(name) ?? "") < conversationTime;
  /** What the message says that the visitor is about to write. */
  let entry: Fields = {};
  const store = createStoreData(
    http,
    ({ attributes }) =>
      events.emit("event:sent", {
        attributes: fieldsOf(attributes),
        event: "cart-fetched",
      }),
    signal
  );
  const pageProduct = createPageProduct(store);
  const metadata = createMetadata({
    availability: () => parts.availability.state,
    campaigns: () => parts.campaigns.metadata,
    email: () => email.current,
    entry() {
      const taken = entry;
      entry = {};
      return taken;
    },
    features,
    followUps: () =>
      account.flag("chat-client-follow-up-suggestions-enabled")
        ? parts.conversation.followUps
        : [],
    idToken: () => assistant.idToken,
    identity,
    isFirst: () => !isRecent(keys.lastMessage) && !isRecent(keys.lastPending),
    isRunning: () => assistant.isRunning,
    pageProduct: pageProduct.current,
    settings,
  });
  const conversation = createConversation({
    applicationId: account.id,
    botName: account.name,
    events,
    isDocked: () => parts.dock.isSheet,
    isRead: () => parts.chat.isOpen && !parts.dock.isSheet,
    metadata: metadata.message,
    onAgent(message) {
      play();
      assistant.onAgent(message);
    },
    onArrival(message) {
      assistant.onArrival(message);
      parts.campaigns.onMessage(message);
    },
    onChange() {
      if (parts.dock.isSheet) {
        // The sheet counts an answer first and shows it then.
        conversation.markRead();
      }
      parts.chat.setUnread(conversation.unread);
      parts.app.refresh();
    },
    onRefused(type) {
      email.onRefused(type);
      parts.handover.onRefused(type);
    },
    onSent: assistant.onSent,
    online: () => parts.availability.online,
    session: () => parts.session,
    signal,
    storage,
  });
  const availability = createAvailability({
    account,
    http,
    onChange: () => parts.place(),
    signal,
  });

  const notices = createNotices(current, signal);
  const drawPage = (view: View, previous: string | undefined) => {
    const { composer } = parts.chat;
    const { placeholder } = view;
    parts.chat.setHeading(view.title, describeStatus(parts.app));
    const { isSheet } = parts.dock;
    const { element: host } = parts.chat.host;
    host.dataset.page = view.look ?? "page";
    host.toggleAttribute(
      "data-online",
      availability.online && !(view.look === "home" && features.assistant())
    );
    parts.chat.setBack(previous !== undefined && !isSheet);
    parts.chat.host.root
      .querySelector("header .icon")
      ?.setAttribute(
        "aria-label",
        previous ? `Go back to ${previous}` : texts.portal("goBack")
      );
    if (placeholder === undefined) {
      composer.setVisible(false);
    } else if (parts.chat.view === "messages") {
      composer.setVisible(true);
      composer.setPlaceholder(
        isSheet ? texts.app("inputInitialPlaceholder") : placeholder
      );
      composer.setAttachVisible(
        view.attachments === true && settings.attachments && !isSheet
      );
    }
    notices.draw(describeClosing(parts.app));
    parts.privacyNotice.draw(noticed.has(parts.app.path));
    parts.header.draw(parts.storefront.offersCart, parts.storefront.count);
    view.refresh?.();
    offersInput = placeholder !== undefined && parts.app.path === paths.chat;
    if (awaitsInput && offersInput) {
      awaitsInput = false;
      focusInput();
    }
  };
  const router = createRouter(current, signal, {
    onDraw: drawPage,
    onPage() {
      entered = false;
      notices.clear();
      if (rendered) {
        parts.storefront.readCart();
      }
    },
  });
  const handover = createHandover(current, router, whenConnected);

  const onFrame = (type: string, data: Value) => {
    if (type === "conversation-message") {
      kept.note(parts.session.conversation, [data ?? null]);
    } else if (messageLists.has(type)) {
      kept.note(parts.session.conversation, fieldsOf(data).messages);
    }
    if (conversation.onFrame(type, data) || handover.onFrame(type, data)) {
      return;
    }
    if (shared?.onFrame(type, data)) {
      parts.app.refresh();
      return;
    }
    if (type === "agents-status-update") {
      availability.setAgents(data);
    } else if (type === "ai-agent-execution-update") {
      assistant.onExecution(data);
    }
  };
  const onConnected = () => {
    events.emit("connected");
    if (signal.aborted) {
      return;
    }
    const customer = options.customerEmail;
    if (
      customer &&
      !placeholderCustomer.test(customer) &&
      customer !== email.current
    ) {
      email.report(customer);
    }
    conversation.onConnected();
    shared?.onConnected();
    waiting.run();
    if (options.shareCart !== false) {
      void parts.storefront.share();
    }
    parts.app.refresh();
  };
  const session = createSession({
    account,
    http,
    kept,
    language: texts.language,
    onClosed() {
      conversation.fail();
      events.emit("disconnected");
      parts.app.refresh();
    },
    onFailed: () => conversation.fail(),
    onMessage: onFrame,
    onOpen: onConnected,
    signal,
    storage,
    whenChosen: privacy.whenChosen,
  });

  const onRegular = () => {
    parts.campaigns.cover();
    focusInput();
    storage.set(keys.opened, new Date().toISOString());
    if (router.path !== paths.chat) {
      portal.journey();
    }
    events.emit("widget:opened");
    if (signal.aborted) {
      return;
    }
    parts.starters.check();
    conversation.markRead();
    void session.connect();
    if (!rendered) {
      rendered = true;
      parts.storefront.readCart();
    }
    track("session-start");
  };
  const onOpened = () => {
    parts.rules.onOpened();
    if (features.assistant()) {
      void pageProduct.prepare();
    }
    if (parts.dock.isSheet) {
      focusInput();
      conversation.markRead();
      void session.connect();
      track("session-start", { metadata: { chat_layout: "docked" } });
      return;
    }
    onRegular();
  };
  const chat = openWidget(
    { account, options, texts },
    {
      onAction(message, action) {
        if (!handover.onAction(action.id)) {
          router.view?.onAction?.(message, action);
        }
      },
      onBack: router.back,
      onClose() {
        parts.rules.onClosed();
        if (parts.dock.isSheet) {
          parts.dock.onClosed();
          return;
        }
        storage.remove(keys.opened);
        events.emit("widget:closed");
        parts.campaigns.draw();
      },
      onField: (message, value) => router.view?.onField?.(message, value),
      async onFiles(files) {
        const stored = await uploadFiles(parts.app, files);
        if (stored.length > 0 && !signal.aborted) {
          router.view?.onAttachments?.(stored);
        }
      },
      onLauncher() {
        // With something shown beside the launcher, its first press closes that.
        if (parts.campaigns.isShown) {
          parts.campaigns.hide();
          return true;
        }
        if (parts.starters.close()) {
          return true;
        }
        if (
          !chat.isOpen &&
          awaitsAnswer(parts.app) &&
          router.path !== paths.chat
        ) {
          router.replace(paths.chat);
        }
        return false;
      },
      onOpen: onOpened,
      onSend(text) {
        const { path } = router;
        parts.campaigns.noteAnswer();
        router.view?.onText?.(text);
        track("message-sent-by-shopper");
        if (router.path === path) {
          chat.composer.focus();
        } else {
          focusInput(true);
        }
      },
    }
  );
  signal.addEventListener("abort", chat.dispose, { once: true });
  // The line below the title tells when agents are back, and follows the clock.
  chat.host.root.querySelector(".heading p")?.setAttribute("role", "status");
  const sight = createSight({
    isOn: account.flag("client-redesign-tracking-events"),
    list: () => chat.messages.element,
    signal,
    track,
  });
  chat.composer.element.addEventListener("keypress", () =>
    router.view?.onTyping?.()
  );
  chat.composer.element.addEventListener("focusin", markSeen);

  chat.host.root.addEventListener("click", (event) => {
    const { target } = event;
    const link = target instanceof Element && target.closest("a");
    if (link && settings.linksInNewPage === false) {
      link.target = "_top";
    }
    if (link && parts.app.products.pressReference(link)) {
      event.preventDefault();
    }
  });

  let signingIn: Promise<SignedIn | undefined> | undefined;
  const signIn = async (mode: SignInMode) => {
    signingIn ??= openSignIn(parts.app, mode, signal);
    const result = await signingIn;
    signingIn = undefined;
    if (result?.email && !signal.aborted) {
      email.report(result.email);
    }
    return result;
  };
  const app: App = {
    account,
    assistant,
    availability,
    back: router.back,
    chat,
    conversation,
    drawCampaignExtras: (message) => parts.campaigns.drawMessage(message),
    get email() {
      return email.current;
    },
    emailAsked: email.asked,
    emailTaken: email.taken,
    events,
    features,
    go: router.go,
    handOver: handover.send,
    home: router.home,
    http,
    identity,
    get isSheet() {
      return parts.dock.isSheet;
    },
    metadata,
    notify: notices.show,
    get offered() {
      return offered;
    },
    async openOrders() {
      const signedIn = portal.signedIn ? undefined : await signIn("orders");
      if (portal.signedIn || signedIn?.token) {
        router.go(paths.orders);
      }
    },
    options,
    get path() {
      return router.path;
    },
    portal,
    products: createProducts(current, store),
    refresh: router.refresh,
    replace: router.replace,
    reportEmail: email.report,
    session,
    setEmail: email.set,
    settings,
    get showsLatest() {
      return parts.dock.showsLatest;
    },
    sight,
    signIn,
    signal,
    get state() {
      return router.state;
    },
    storage,
    texts,
    track,
    unnotify: notices.clear,
  };

  Object.assign(parts, {
    app,
    availability,
    chat,
    conversation,
    handover,
    session,
  });

  const storefront = createStorefront(current, store, database, signal);
  const privacyNotice = createPrivacyNotice(current);
  const header = createHeader(current, {
    onCart() {
      void storefront.openCart();
    },
    onOrders() {
      track("header-orders-clicked");
      void app.openOrders();
    },
    onSignOut: () => openSignOut(app, app.refresh),
  });
  const campaigns = createCampaigns(current, store, database, signal, {
    isDocked: () => parts.dock.isWanted,
    onDraw: () => parts.showLauncher(),
    onReply() {
      router.replace(paths.chat);
      // The visitor already read the campaigns that open the conversation.
      entered = true;
      if (parts.dock.isWanted) {
        parts.dock.openSheet();
        return;
      }
      parts.open();
    },
  });
  const dock = createDock(current, signal, {
    dismissCampaigns: () => campaigns.hide(),
    isCampaignShown: () => campaigns.isShown,
    joinCampaigns: () => campaigns.accept(),
    noteAnswer: () => campaigns.noteAnswer(),
    offersCart: () => storefront.offersCart && storefront.count > 0,
    onCart() {
      void storefront.openCart();
    },
    onOrders() {
      dock.openRegular();
      void app.openOrders();
    },
    onRegular,
  });
  const ways = {
    isBlocked: () => campaigns.isShown || dock.isActive,
    onAsk(text: string, details: Fields) {
      parts.open();
      whenConnected(() =>
        say(app, { html: text, metadata: details, text }, { outside: true })
      );
    },
  };
  const starters = account.flag(
    "chat-client-ui-floating-shopper-engagement-widget"
  )
    ? createEngagement(current, store, signal, {
        ...ways,
        onAskAnything(details) {
          entry = compact(details);
          if (router.path !== paths.chat) {
            router.replace(paths.chat);
          }
          parts.open();
          focusInput();
        },
      })
    : createStarters(current, store, signal, ways);
  const rules = createWindowRules(current, signal, {
    close: chat.close,
    onChange: () => parts.place(),
  });
  /** A campaign brings the launcher along, also where the chat itself stays away. */
  const showLauncher = () =>
    chat.setLauncherVisible((offered || campaigns.isShown) && !dock.isActive);
  const place = () => {
    const { isWithheld, lingers } = rules;
    offered = placeWidget({
      account,
      availability,
      chat,
      isWithheld,
      lingers,
      settings,
    });
    dock.check();
    if (wasOnline && !availability.online) {
      campaigns.leave();
    }
    showLauncher();
    wasOnline = availability.online;
    chat.setLauncherText(launcherTextOf(account, texts));
    colorBubbles(chat, account, options, availability.online);
    app.refresh();
  };
  /** Page code opens the chat. The event fires even when it is open already. */
  const open = () => {
    if (dock.isWanted) {
      // The docked chat closes the ordinary window as soon as page code opens it.
      events.emit("widget:opened");
      events.emit("widget:closed");
    } else if (chat.isOpen) {
      events.emit("widget:opened");
    } else {
      chat.open();
    }
  };

  Object.assign(parts, {
    campaigns,
    dock,
    header,
    open,
    place,
    privacyNotice,
    rules,
    showLauncher,
    starters,
    storefront,
  });

  // The header and its notice name times that pass while the chat is open.
  every(signal, minute, () => {
    if (chat.isOpen) {
      app.refresh();
    }
  });

  /** Open one of the pages that links and page code can name. */
  const showPage = (page: "chat" | "conversation" | "homepage") => {
    if (page === "homepage") {
      router.replace(paths.home);
    } else {
      router.replace(
        page === "chat" || availability.online ? paths.chat : paths.offline
      );
    }
  };

  router.show();
  dock.attach();
  place();
  assistant.restore();
  void availability.refresh();
  onConvert(options, signal, () => later(signal, patience, storefront.start));
  startVisit(features, identity, signal);
  return {
    app,
    campaigns,
    dock,
    leave: identity.leave,
    open,
    place,
    router,
    showPage,
    starters,
    store,
    storefront,
    whenConnected,
  };
};
export type Running = NonNullable<Awaited<ReturnType<typeof startApp>>>;

/** Load the account and start one chat, which ends with the signal. */
export const startRuntime = async (
  options: GorgiasOptions,
  events: Events,
  signal: AbortSignal
) => {
  const source = await loadConfiguration(options, signal);
  if (signal.aborted) {
    return;
  }
  if (!source) {
    console.warn(
      "The Gorgias chat did not start, because its settings could not be loaded. Check `appKey` or `config`."
    );
    return;
  }
  const account = readAccount(source.configuration, options.appKey);
  return startApp(
    { account, bundleUrl: source.bundleUrl },
    options,
    events,
    signal
  );
};
