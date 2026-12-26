import { isCallable } from "@ownside/core/callable";
import { exposeGlobal, later } from "@ownside/core/client";
import {
  compact,
  fieldsOf,
  listOf,
  numberOf,
  parseFields,
  parseValue,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { chatEvents } from "./chat-api.js";
import type { ChatEvents, ChatSettings, Conversations } from "./chat-api.js";
import { classicPlace } from "./chat-classic.js";
import { chatContext, delayOf, startsOpen } from "./chat-context.js";
import type { ChatPageSettings } from "./chat-context.js";
import {
  chatCookies,
  forgetChat,
  lifetimes,
  readChatCookie,
  readPosition,
  saveChatCookie,
} from "./chat-cookies.js";
import { readDevice } from "./chat-device.js";
import { chatLine } from "./chat-frame.js";
import { adoptStyle, chatNames, chatStyle } from "./chat-look.js";
import { capturePage, listenToVoice } from "./chat-media.js";
import { clearPlace, place, spotOf } from "./chat-place.js";
import { isSpotlightLauncher, spotlightPlace } from "./chat-spotlight.js";
import {
  calmed,
  switchable,
  titleNotes,
  watchLeaving,
  watchScroll,
} from "./chat-watch.js";
import { addStyle, node } from "./dom.js";
import { request } from "./page-request.js";

export interface ChatPage extends ChatPageSettings {
  disabledHsPopups?: string[];
  HubSpotConversations?: Conversations;
  hsConversationsOnReady?: (() => void)[];
  hubspot_live_messages_running?: boolean;
}
export interface ChatHost {
  api: string;
  app: string;
  /** Whether HubSpot may hear about the visitor of the tracker. */
  knowsVisitor: () => boolean;
  /** Hear later choices of the visitor. */
  onConsent: (listener: (isAllowed: boolean) => void) => void;
  onVisitor: (listener: (id: string) => void) => void;
  page: ChatPage;
  portalId: string;
  settings: ChatSettings;
}
interface Widget extends ChatHost {
  events: ChatEvents;
  /** Forget this chat, and begin with a new one. */
  restart: () => void;
  signal: AbortSignal;
}
type LoadOptions = Parameters<Conversations["widget"]["load"]>[0];
type RefreshOptions = Parameters<Conversations["widget"]["refresh"]>[0];
type MetaOptions = Parameters<
  Conversations["widget"]["updateEntryUrlMetadata"]
>[0];

/** Accounts for which a page from the browser's history opens a new chat. */
const reloaders = new Set(["53"]);
const settingsOf = ({ page, settings }: ChatHost): ChatSettings => ({
  loadImmediately: true,
  ...compact({ ...page.hsConversationsSettings }),
  ...compact({ ...settings }),
});
const announce = (messageWillRender: boolean) =>
  window.dispatchEvent(
    Object.assign(new Event("hubspot:messages:initialized"), {
      messageWillRender,
    })
  );
const runReady = (page: ChatPage, failed: (message: string) => void) => {
  for (const task of page.hsConversationsOnReady ?? []) {
    try {
      if (isCallable(task)) {
        task();
      }
    } catch (error) {
      failed(error instanceof Error ? error.message : String(error));
    }
  }
};

const box = () => document.querySelector<HTMLElement>(`#${chatNames.box}`);
const isMobile = () => readDevice().isMobile;
const readDrag = (data: Value) => {
  const { deltaX, deltaY, phase } = fieldsOf(data);
  return [textOf(phase), Number(deltaX), Number(deltaY)] as const;
};
const keepSize = (name: string, data: Value) =>
  saveChatCookie(name, JSON.stringify(data), lifetimes.sixMonths);
const setOpacity = (opacity: string) =>
  box()?.style.setProperty("opacity", opacity);

const createWidget = (host: Widget) => {
  const { events, page, portalId, restart, signal } = host;
  const settings = () => settingsOf(host);
  const context = chatContext({ ...host, settings });
  const root = document.documentElement;
  let answer: Fields = {};
  let isDebugging = false;
  let isOpen = startsOpen(Boolean(settings().inlineEmbedSelector)) ?? false;
  let state: "loaded" | "none" | "pending" = "none";
  let shown: AbortController | undefined;
  let menuHeight: number | undefined;

  const note = (text: string) => {
    if (isDebugging) {
      console.info(`HubSpot chat: ${text}`);
    }
  };
  const isFullscreen = () => Boolean(settings().isFullscreen);
  const isSpotlight = () =>
    isSpotlightLauncher(answer) && !isMobile() && !isFullscreen();
  const isDraggable = () =>
    Boolean(answer.draggable) &&
    !isSpotlight() &&
    !isMobile() &&
    !isFullscreen();

  const handlers = new Map<
    string,
    (data: Value, source: MessageEvent["source"]) => void
  >();
  const line = chatLine({
    hear: (type, data, source) => handlers.get(type)?.(data, source),
    origin: new URL(context.origin).origin,
    signal,
    uuid: context.uuid,
  });
  const { send } = line;
  const reportUse = (eventName: string, properties: Fields) =>
    send("track-api-usage", {
      eventName: `HubspotConversations-${eventName}`,
      properties,
    });
  const moved = () =>
    send("track-widget-dragged", {
      isOpen,
      timeOnPage: Math.round(performance.now() / 1000),
    });
  const card = spotlightPlace({
    answer: () => answer,
    box,
    isOpen: () => isOpen,
    moved,
    signal,
  });
  const corner = classicPlace({
    answer: () => answer,
    box,
    isDraggable,
    moved,
    send,
  });
  const align = () => (isSpotlight() ? card : corner).align();
  const clamp = () => {
    if (!isMobile() && !isFullscreen()) {
      (isSpotlight() ? card : corner).clamp();
    }
  };
  const setAnswer = (next: Fields) => {
    answer = next;
    if (isSpotlight()) {
      card.restore();
    }
    align();
  };

  const requestOpen = () => {
    if (isOpen) {
      note("the chat is open already");
    } else {
      send("request-open");
    }
  };
  const requestClose = () => {
    if (isOpen) {
      send("request-close");
    } else {
      note("the chat is closed already");
    }
  };
  const outside = switchable(signal, (active) =>
    document.addEventListener(
      "mousedown",
      ({ target }) => {
        // SAFETY: The target of a pointer event in a document is a node.
        if (!isMobile() && box()?.contains(target as Node) === false) {
          requestClose();
        }
      },
      { signal: active }
    )
  );
  const remove = () => {
    shown?.abort();
    shown = undefined;
    outside.stop();
    line.setFrame(undefined);
    root.classList.remove(chatNames.isFullscreen, chatNames.isOpen);
    state = "none";
  };
  signal.addEventListener(
    "abort",
    () => {
      remove();
      root.classList.remove(chatNames.isMobile);
    },
    { once: true }
  );

  const resized = () => {
    send("browser-window-resize", {
      height: window.innerHeight,
      width: window.innerWidth,
    });
    clamp();
  };
  const loaded = (visible: AbortSignal) => {
    later(visible, 0, () =>
      events.emit("widgetLoaded", { message: "widget has loaded" })
    );
    resized();
    state = "loaded";
  };
  const buildBox = (frame: HTMLIFrameElement) => {
    const parent = node(
      "div",
      { "aria-label": "Chat Widget", role: "region" },
      node("div", { class: chatNames.shadow }),
      frame
    );
    parent.id = chatNames.box;
    parent.style.colorScheme = "light";
    parent.classList.toggle(
      chatNames.noPrint,
      Boolean(settings().shouldHideChatOnPrint)
    );
    const hasHandle = isDraggable();
    const edge = answer.widgetLocation === "RIGHT_ALIGNED" ? "right" : "left";
    const spot = hasHandle && readPosition(edge);
    if (spot) {
      place(parent, edge, spot);
    }
    parent.style.minHeight = "96px";
    parent.style.minWidth = hasHandle ? "116px" : "100px";
    return parent;
  };
  /** Open the page of the chat, which HubSpot hosts. */
  const show = () => {
    const { inlineEmbedSelector } = settings();
    root.classList.toggle(chatNames.isMobile, isMobile());
    root.classList.toggle(
      chatNames.isFullscreen,
      isFullscreen() && !inlineEmbedSelector
    );
    const frame = node("iframe", {
      allowfullscreen: true,
      "data-test-id": "chat-widget-iframe",
      id: inlineEmbedSelector ? chatNames.inlineFrame : chatNames.frame,
      src: context.frameAddress(),
      title: "Chat Widget",
    });
    const visible = new AbortController();
    const parentPlace = inlineEmbedSelector
      ? document.querySelector(inlineEmbedSelector)
      : document.body;
    if (!parentPlace || (!inlineEmbedSelector && box())) {
      note("there is no place for the chat on this page");
      state = "none";
      return;
    }
    frame.addEventListener("load", () => loaded(visible.signal), {
      signal: visible.signal,
    });
    const parent = inlineEmbedSelector
      ? node("div", { "aria-label": "Chat Widget", role: "region" }, frame)
      : buildBox(frame);
    if (inlineEmbedSelector) {
      parent.id = chatNames.inlineBox;
      parent.style.colorScheme = "light";
    }
    parentPlace.append(parent);
    line.setFrame(frame);
    shown = visible;
    visible.signal.addEventListener("abort", () => parent.remove(), {
      once: true,
    });
    if (!inlineEmbedSelector) {
      corner.prepare(visible.signal);
      align();
    }
  };

  /** Ask HubSpot which chat this visitor should see here. */
  const ask = async () => {
    const { status, text } = await request({
      headers: { "X-HubSpot-Messages-Uri": context.pageAddress() },
      method: "GET",
      signal,
      url: context.requestAddress(),
    });
    if (signal.aborted) {
      return;
    }
    const isAnswered = status === 200 || status === 304;
    const next = isAnswered ? parseFields(text) : undefined;
    if (!next && status !== 204 && status !== 404) {
      console.warn("HubSpot did not say which chat to show");
    }
    return next;
  };
  const load = calmed(signal, 1000, async (options: LoadOptions) => {
    if (state !== "none") {
      note("the chat is loading, or has loaded already");
      return;
    }
    state = "pending";
    if (options?.widgetOpen) {
      saveChatCookie(chatCookies.isOpen, "true", lifetimes.halfHour);
    }
    const next = await ask();
    if (signal.aborted) {
      return;
    }
    if (!next) {
      state = "none";
      announce(false);
      return;
    }
    const isShown = next["@type"] !== "HIDE_WIDGET" && Boolean(next.sessionId);
    if (isShown) {
      const begin = () => {
        setAnswer(next);
        show();
      };
      const delay = delayOf(next, isMobile());
      if (delay === undefined) {
        begin();
      } else {
        later(signal, delay, begin);
      }
    } else {
      state = "none";
      const { description, reason } = fieldsOf(next.metadata);
      if (description || reason) {
        events.emit("widgetHidden", compact({ description, reason }));
      }
    }
    announce(isShown);
  });
  const refresh = calmed(signal, 1000, async (options: RefreshOptions = {}) => {
    if (state === "pending") {
      note("the chat is loading");
      return;
    }
    const goToNewThread = () => {
      if (options.openToNewThread) {
        send("open-to-new-thread");
      }
    };
    if (state === "none") {
      load();
      goToNewThread();
      return;
    }
    if (options.setIdentification) {
      context.refreshIdentity();
      send("visitor-identification-attributes", context.identity());
    }
    const next = await ask();
    if (!next) {
      return;
    }
    setAnswer(next);
    if (next["@type"] === "HIDE_WIDGET") {
      remove();
    } else {
      send("refresh-widget-data", { ...next, ...context.facts() });
    }
    goToNewThread();
  });
  const openHelp = (target: Fields) => {
    if (
      state === "loaded" &&
      fieldsOf(answer.message).knowledgeBaseEnabled &&
      !isSpotlight()
    ) {
      requestOpen();
      send("open-to-kb-content", target);
    } else {
      note("the chat shows no help articles now");
    }
  };
  const describePage = ({
    description,
    title,
  }: NonNullable<MetaOptions> = {}) =>
    send("entry-url-metadata", {
      description:
        description ??
        document
          .querySelector('meta[name="description"]')
          ?.getAttribute("content") ??
        "",
      title: title ?? document.title,
    });

  const titles = titleNotes(signal);
  const scrolling = switchable(signal, (active) =>
    watchScroll(active, (scrollPercentage) =>
      send("scroll-percentage-change", { scrollPercentage })
    )
  );
  const leaving = switchable(signal, (active) =>
    watchLeaving(active, () => send("exit-intent"))
  );
  const voice = switchable(signal, (active) => {
    const listen = async () => {
      const isHeard = await listenToVoice(active, (level) =>
        send("voice-waveform-data", { level })
      );
      if (!active.aborted) {
        send(
          isHeard ? "voice-recording-started" : "voice-mic-permission-error"
        );
      }
    };
    void listen();
  });
  const setSize = (data: Value) => {
    const { height, width } = fieldsOf(data);
    const element = box();
    if (element && height && width) {
      element.style.height = `${Number(height)}px`;
      element.style.width = `${Number(width)}px`;
    }
  };
  const setMenu = (data: Value) => {
    const { extraHeight, isOpen: isMenuOpen } = fieldsOf(data);
    const element = box();
    if (!element) {
      return;
    }
    if (isMenuOpen) {
      menuHeight ??= element.getBoundingClientRect().height;
      element.style.height = `${menuHeight + (numberOf(extraHeight) ?? 0)}px`;
    } else if (menuHeight !== undefined) {
      element.style.height = `${menuHeight}px`;
      menuHeight = undefined;
    }
  };
  const unexpand = () => {
    box()?.classList.remove(chatNames.isExpanded);
    if (isSpotlight()) {
      send("spotlight-card-position", { position: null });
      card.unexpand();
    }
  };
  const setOpen = (data: Value) => {
    const { isOpen: isNowOpen, isUser } = fieldsOf(data);
    const element = box();
    if (!element) {
      return;
    }
    isOpen = Boolean(isNowOpen);
    if (isSpotlight()) {
      card.opened();
    }
    if (isUser) {
      saveChatCookie(chatCookies.isOpen, String(isOpen), lifetimes.halfHour);
    }
    root.classList.toggle(chatNames.isOpen, isOpen);
    element
      .querySelector(`.${chatNames.shadow}`)
      ?.classList.toggle("active", isOpen);
    if (!isOpen) {
      unexpand();
    }
    if (isOpen && isSpotlight()) {
      outside.start();
    } else {
      outside.stop();
    }
  };
  const answerFrame = (data: Value, source: MessageEvent["source"]) => {
    if (fieldsOf(data).isDetachedVisitor === true) {
      line.detach(source);
    }
    const current = settings();
    line.answer(source, "widget-data", {
      ...answer,
      ...context.facts(),
      notificationAudio: current.notificationAudio,
    });
    const used = {
      disableAttachment: current.disableAttachment,
      disableInitialInputFocus: current.disableInitialInputFocus,
      enableWidgetCookieBanner: current.enableWidgetCookieBanner,
      inlineEmbedSelector: current.inlineEmbedSelector,
      loadImmediately: current.loadImmediately === false,
    };
    const names = Object.entries(used).flatMap(([name, value]) =>
      value ? [[name, true] as const] : []
    );
    if (names.length > 0) {
      reportUse("hsConversationsSettings-used", Object.fromEntries(names));
    }
    const size = parseFields(readChatCookie(chatCookies.size));
    if (size) {
      send("widget-size-preference", size);
    }
    if (isSpotlight()) {
      const cardSize = parseFields(readChatCookie(chatCookies.spotlightSize));
      if (cardSize) {
        send("spotlight-widget-size-preference", cardSize);
      }
      if (card.layout) {
        send("spotlight-layout-preference", { layout: card.layout });
      }
    }
  };
  const capture = async () => {
    setOpacity("0");
    const picture = await capturePage();
    if (picture) {
      send("screen-capture-blob", picture);
    }
    setOpacity("1");
  };
  let calling: AbortController | undefined;
  /** The chat asks the site itself for data, where HubSpot hosts the site. */
  const callSite = async (data: Value) => {
    const { data: body, type, url } = fieldsOf(data);
    const address = new URL(`/_hcms${textOf(url) ?? ""}`, location.origin);
    // The page of the chat may not reach other parts of the site.
    if (
      address.origin !== location.origin ||
      !address.pathname.startsWith("/_hcms/")
    ) {
      return;
    }
    calling?.abort();
    calling = new AbortController();
    const method = type === "POST" || type === "PUT" ? type : "GET";
    const { status, text } = await request({
      ...(body !== undefined && body !== null && { body: String(body) }),
      method,
      signal: AbortSignal.any([signal, calling.signal]),
      url: address.pathname + address.search,
    });
    if (signal.aborted) {
      return;
    }
    const reply = parseValue(text);
    const isDone = reply !== undefined && status < 300;
    send("api-request-result", {
      data: reply === undefined ? "Invalid api response" : reply,
      result: isDone ? "succeeded" : "failed",
      url,
    });
  };
  const labelBox = (data: Value) => {
    const labels = fieldsOf(data);
    const title = textOf(
      labels["conversations-visitor-ui.visitorExperienceAriaLabels.chatWidget"]
    );
    const drag = textOf(
      labels[
        "conversations-visitor-experience-components.visitorExperienceAriaLabels.drag"
      ]
    );
    const frame = document.querySelector(
      `#${chatNames.frame},#${chatNames.inlineFrame}`
    );
    if (title && frame) {
      frame.setAttribute("title", title);
      frame.parentElement?.setAttribute("aria-label", title);
    }
    if (drag) {
      corner.setHandleTitle(drag);
    }
  };
  const expand = () => {
    const element = box();
    if (element) {
      if (isSpotlight()) {
        send("spotlight-card-position", {
          position: { ...spotOf(element, "left") },
        });
        card.expand(element);
      }
      element.classList.add(chatNames.isExpanded);
    }
  };
  for (const [type, handler] of Object.entries({
    "api-request": (data: Value) => {
      void callSite(data);
    },
    "classic-widget-arrows": (data: Value) => {
      const { side, width } = fieldsOf(data);
      corner.setArrows(textOf(side), numberOf(width) ?? 0);
    },
    "classic-widget-drag": (data: Value) => corner.drag(...readDrag(data)),
    "classic-widget-step": (data: Value) => {
      const { direction, toEdge } = fieldsOf(data);
      corner.step(textOf(direction), toEdge === true);
    },
    "clear-page-title-notification": titles.clear,
    "closed-welcome-message": () =>
      saveChatCookie(chatCookies.noWelcome, "true", lifetimes.day),
    "drag-handle-position-change": (data: Value) =>
      corner.setHandle(textOf(fieldsOf(data).dragHandleState) ?? ""),
    "external-api-event": (data: Value) => {
      const { eventType, payload } = fieldsOf(data);
      const event = textOf(eventType) ?? "";
      if (event !== "emailCaptured" || settings().enableEmailCapturedEvent) {
        events.emit(event, fieldsOf(payload));
      }
    },
    "i18n-labels": labelBox,
    "iframe-resize": (data: Value) => {
      setSize(data);
      if (isSpotlight()) {
        card.resized();
      }
      clamp();
    },
    "iframe-resize-drag-expand": setSize,
    "input-text-changed": (data: Value) =>
      events.emit("inputTextChanged", { text: fieldsOf(data).text }),
    "lightbox-close": unexpand,
    "lightbox-open": expand,
    "open-change": setOpen,
    "refresh-widget-data": (data: Value) => {
      const { openToNewThread, setIdentification } = fieldsOf(data);
      refresh({
        openToNewThread: Boolean(openToNewThread),
        setIdentification: Boolean(setIdentification),
      });
    },
    "request-widget": answerFrame,
    "reset-to-default-launcher-position": () => {
      const element = box();
      if (element) {
        clearPlace(element);
      }
    },
    "restore-saved-launcher-position": corner.restore,
    "screen-capture-request": () => {
      void capture();
    },
    "show-page-title-notification": (data: Value) =>
      titles.show(textOf(fieldsOf(data).title) ?? ""),
    "spotlight-drag": (data: Value) => {
      if (isSpotlight()) {
        card.drag(...readDrag(data));
      }
    },
    "spotlight-layout-changed": (data: Value) => {
      if (isSpotlight()) {
        card.setLayout(textOf(fieldsOf(data).layout));
      }
    },
    "spotlight-menu-resize": setMenu,
    "start-track-exit-intent": leaving.start,
    "start-track-scroll-percentage": scrolling.start,
    "stop-track-exit-intent": leaving.stop,
    "stop-track-scroll-percentage": scrolling.stop,
    "store-messages-cookie": (data: Value) => {
      context.markReturning();
      send("first-visitor-session", { isFirstVisitorSession: false });
      saveChatCookie(chatCookies.visitor, String(data), lifetimes.sixMonths);
    },
    "store-spotlight-widget-size-preference": (data: Value) => {
      if (isSpotlight()) {
        keepSize(chatCookies.spotlightSize, data);
      }
    },
    "store-widget-size-preference": (data: Value) =>
      keepSize(chatCookies.size, data),
    "voice-recording-confirm": voice.stop,
    "voice-recording-discard": voice.stop,
    "voice-recording-request": voice.start,
  })) {
    handlers.set(type, handler);
  }

  /** HubSpot counts which parts of the API pages use. */
  const used = (method: string) => reportUse("api-method-used", { method });
  const api: Conversations = {
    clear(options) {
      if (options?.resetWidget) {
        remove();
      }
      forgetChat();
      if (options?.resetWidget) {
        restart();
      }
      used("clear");
    },
    debug(isOn) {
      isDebugging = isOn;
    },
    off: events.off,
    on(event, listener) {
      events.on(event, listener);
      reportUse("api-event-listener-registered", { event });
    },
    resetAndReloadWidget() {
      remove();
      forgetChat();
      page.hubspot_live_messages_running = false;
      restart();
    },
    widget: {
      close() {
        requestClose();
        used("close");
      },
      load(options) {
        load(options);
        used("load");
      },
      open() {
        requestOpen();
        used("open");
      },
      openToArticle(articleId) {
        openHelp({ articleId, type: "article" });
        used("openToArticle");
      },
      openToCategory(categoryId) {
        openHelp({ categoryId, type: "category" });
        used("openToCategory");
      },
      openToKnowledgeBase() {
        openHelp({ type: "knowledge-base" });
        used("openToKnowledgeBase");
      },
      refresh(options) {
        refresh(options);
        used("refresh");
      },
      remove() {
        remove();
        used("remove");
      },
      setInputText(text, sendMessage) {
        if (shown) {
          send("set-input-text", { sendMessage, text });
        } else {
          note("there is no chat to write into");
        }
        used("setInputText");
      },
      status() {
        used("status");
        return { loaded: state === "loaded", pending: state === "pending" };
      },
      updateEntryUrlMetadata(options) {
        describePage(options);
        used("updateEntryUrlMetadata");
      },
    },
  };
  const watchMetadata = () => {
    const observer = new MutationObserver((changes) => {
      if (!titles.isRunning()) {
        for (const _change of changes) {
          later(signal, 0, describePage);
        }
      }
    });
    const title = document.querySelector("title");
    const description = document.querySelector('meta[name="description"]');
    if (title) {
      observer.observe(title, { childList: true });
    }
    if (description) {
      observer.observe(description, { attributes: true });
    }
    signal.addEventListener("abort", () => observer.disconnect(), {
      once: true,
    });
  };
  return {
    api,
    load,
    start() {
      if (Array.isArray(page.hsConversationsOnReady)) {
        reportUse("hsConversationsOnReady-used", {
          method: "hsConversationsOnReady",
        });
        runReady(page, note);
      }
      if (signal.aborted) {
        return;
      }
      window.addEventListener(
        "hashchange",
        () => {
          if (/#hs-chat-open/iu.test(location.href)) {
            requestOpen();
          }
        },
        { signal }
      );
      window.addEventListener("resize", resized, { passive: true, signal });
      window.addEventListener(
        "pageshow",
        ({ persisted }) => {
          if (persisted && reloaders.has(portalId)) {
            remove();
            load();
          }
        },
        { signal }
      );
      host.onConsent((isAllowed) => {
        if (!signal.aborted) {
          send("global-cookie-opt-out", {
            globalCookieOptOut: isAllowed ? "no" : "yes",
          });
        }
      });
      host.onVisitor((utk) => {
        if (!signal.aborted) {
          send("hubspot-utk", { utk });
        }
      });
      if (settings().loadImmediately) {
        load();
      }
      send("visitor-identification-attributes", context.identity());
      describePage();
      watchMetadata();
    },
  };
};

const notLoaded = () =>
  console.warn(
    "HubSpot's chat waits for HubSpotConversations.widget.load(), because loadImmediately is false."
  );
/** The API of a chat that has not been loaded. */
const waitingApi = (
  { off, on }: ChatEvents,
  load: (options: LoadOptions) => void
): Conversations => ({
  clear: notLoaded,
  debug: notLoaded,
  off,
  on,
  resetAndReloadWidget: notLoaded,
  widget: {
    close: notLoaded,
    load,
    open: notLoaded,
    openToArticle: notLoaded,
    openToCategory: notLoaded,
    openToKnowledgeBase: notLoaded,
    refresh: notLoaded,
    remove: notLoaded,
    setInputText: notLoaded,
    status: () => ({ loaded: false, pending: false }),
    updateEntryUrlMetadata: notLoaded,
  },
});
/** HubSpot opens some pages in the chat, or replaces it with another tool. */
const isUnfit = ({ disabledHsPopups }: ChatPage) =>
  listOf(disabledHsPopups).includes("LIVE_CHAT") ||
  /Windows Phone/iu.test(navigator.userAgent);

/** Show the chat of an account, until the signal aborts. */
export const startChat = (host: ChatHost, signal: AbortSignal) => {
  const { page } = host;
  if (
    page.hubspot_live_messages_running ||
    /^\/_hcms\/(?:livechat\/embedded-content|customer-agent-embed)$/iu.test(
      location.pathname
    )
  ) {
    return;
  }
  let current: AbortController | undefined;
  let hideApi: (() => void) | undefined;
  const setApi = (api: Conversations) => {
    hideApi?.();
    hideApi = exposeGlobal(page, "HubSpotConversations", api);
  };
  const begin = () => {
    if (signal.aborted) {
      return;
    }
    current?.abort();
    current = new AbortController();
    const active = AbortSignal.any([signal, current.signal]);
    if (settingsOf(host).avoidInlineStyles) {
      adoptStyle(chatStyle, active);
    } else {
      addStyle("hs-messages-style", chatStyle, active);
    }
    const events = chatEvents();
    const launch = () => {
      page.hubspot_live_messages_running = true;
      const widget = createWidget({
        ...host,
        events,
        restart: begin,
        signal: active,
      });
      if (isUnfit(page)) {
        announce(false);
      } else {
        setApi(widget.api);
        widget.start();
      }
      return widget;
    };
    if (settingsOf(host).loadImmediately) {
      launch();
    } else {
      setApi(
        waitingApi(events, (options) => {
          if (!active.aborted) {
            launch().load(options);
          }
        })
      );
      runReady(page, notLoaded);
    }
  };
  signal.addEventListener(
    "abort",
    () => {
      hideApi?.();
      page.hubspot_live_messages_running = false;
    },
    { once: true }
  );
  begin();
};
