import { later } from "@ownside/core/client";
import {
  textOf,
  fieldsOf,
  isFlag,
  listOf,
  numberOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { createChat } from "@ownside/widget/chat";
import type { Chat } from "@ownside/widget/chat";
import { element } from "@ownside/widget/dom";
import { createHost } from "@ownside/widget/host";
import type { WidgetHost } from "@ownside/widget/host";

import { drawAttachments } from "./attachments-view.js";
import { addGifPicker, uploadFile } from "./attachments.js";
import { createCards } from "./cards.js";
import { createConversationMenu } from "./conversation-menu.js";
import type { ConversationMenu } from "./conversation-menu.js";
import { createConversationSearch } from "./conversation-search.js";
import type { ConversationSearch } from "./conversation-search.js";
import { authorName, idOf, lastAdminPart } from "./data.js";
import { createEmbeddedComposer } from "./embedded-composer.js";
import { logHomeCards } from "./home-view.js";
import { reportContainer, reportLoaded } from "./layout-reports.js";
import { layoutStyles } from "./layout-styles.js";
import type { Loads } from "./loads.js";
import { conversationView, pathOf } from "./paths.js";
import { createProductView } from "./product-view.js";
import { reportTyped } from "./reports.js";
import type { Route, Services } from "./services.js";
import { launcherSelector } from "./settings.js";
import { drawSheet } from "./sheets.js";
import { createSidePanel } from "./side-panel.js";
import { createSpotlight } from "./spotlight.js";
import { drawTabs, isTab } from "./tabs.js";
import { layerOf, themeOf } from "./theme.js";
import { callOrigin, createThread, reopenOrigin } from "./thread.js";
import { button, viewStyles } from "./ui.js";
import { createViews } from "./views.js";
import type { Drawing, ViewHandlers } from "./views.js";
import { voiceSupported } from "./voice-audio.js";
import { createVoiceCall } from "./voice-call.js";
import { addVoiceNotes } from "./voice-note.js";
import { createWindowSize } from "./window-size.js";

interface Frame {
  /** Button that starts a voice call. */
  call: HTMLElement;
  chat: Chat;
  /** Place of the control that makes the window wide. */
  expander: Element;
  /** Everything below the messages, which only a conversation shows. */
  footer: Element;
  gifs: ReturnType<typeof addGifPicker>;
  menu: ConversationMenu;
  search: ConversationSearch;
  tools: Element[];
  voice: ReturnType<typeof addVoiceNotes>;
}
export interface MessengerHandlers extends Omit<
  ViewHandlers,
  "cards" | "leaveConversation" | "redraw" | "previous"
> {
  closed: () => void;
  /** Conversations or their read state changed. */
  changed: () => void;
  /** The visitor moved, or the messenger closed. */
  moved: (route: Route, open: boolean) => void;
  opened: () => void;
}

export interface GoOptions {
  /** Report the visit as part of opening the messenger. */
  announce?: boolean;
  back?: boolean;
  /** The layout opened by itself, not because of the route. */
  implicit?: boolean;
  /** Leave a closed messenger closed. */
  quiet?: boolean;
  /** The visitor did it, so the focus may move. */
  visitor?: boolean;
}

const tracingDelay = 100;
const typingInterval = 1000;
/** Layer for content beside the messenger. It appears with its first content. */
export const createOverlay = ({ data, session, signal }: Services) => {
  let host: WidgetHost | undefined;
  signal.addEventListener("abort", () => host?.dispose(), { once: true });
  return () => {
    const { settings } = session.state;
    host ??= createHost({
      id: "ownside-intercom-overlay",
      styles: viewStyles,
      theme: themeOf(settings, data.launcher),
      zIndex: layerOf(settings, data.launcher),
    });
    return host;
  };
};

/** Intercom opens where the visitor left, and only then goes to some views. */
const openingPath = (route: Route, from: Route) =>
  route.view === "article" || (isTab(route.view) && route.view !== "messages")
    ? pathOf(from)
    : pathOf(route);

/** The messenger window: its launcher, its views, and the way between them. */
export const createMessenger = (
  services: Services,
  loads: Loads,
  handlers: MessengerHandlers
) => {
  const {
    analytics,
    data,
    emit,
    labels,
    layout,
    metrics,
    options,
    publish,
    session,
    signal,
  } = services;
  let frame: Frame | undefined;
  let routes: Route[] = [];
  let sequence = 0;
  let unread = 0;
  /** The last conversation in the window, until other content replaces it. */
  let shownConversation: string | undefined;
  /** The files of the open conversation cover it. */
  let covered = false;
  /** The widget is open for content that has not arrived. */
  let waiting = false;
  /** The messenger was open at least once. */
  let wasOpen = false;
  /** The view that the messenger is at while it opens again. */
  let reopened: string | undefined;
  /** The view that the visitor saw last. */
  let seen: Route | undefined;
  /** Name and page element of the layout that is on the page. */
  let drawn: string | undefined;
  /** The answer of the service to the last visit. */
  let opening: Promise<boolean> | undefined;
  const settings = () => session.state.settings;
  const current = () => routes.at(-1);
  const atHome = () => current()?.view === "home";

  const cards = createCards(services, {
    openSheet: (sheet) => services.navigate({ sheet, view: "sheet" }),
    startTour(id) {
      frame?.chat.close();
      handlers.startTour(id);
    },
  });
  const thread = createThread(services, () => frame?.chat, {
    cards,
    changed() {
      handlers.changed();
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      redraw(["home", "messages"]);
    },
    drew() {
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      widen();
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      spotlight.drawMeeting();
    },
    identify: handlers.identify,
    starting() {
      if (layout.name === "spotlight") {
        // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
        spotlight.expand();
      } else {
        // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
        embedded.expand("submit");
      }
    },
  });
  /** Wide windows are for products, articles, and visitors who want one. */
  const widen = () => {
    if (current()?.view === "conversation" && thread.carousel.wide) {
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      size.widen();
    }
    frame?.chat.host.element.toggleAttribute(
      "data-expanded",
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      size.isWide
    );
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    frame?.expander.replaceChildren(...expandControl());
  };
  const size = createWindowSize(services, current, () => widen());
  /** Articles and news have the control in the header, without a menu. */
  const expandControl = () => {
    const route = current();
    if (
      !size.available ||
      (route?.view !== "article" && route?.view !== "news-item")
    ) {
      return [];
    }
    const place = pathOf(route);
    return [
      button(
        size.isWide ? "⤡" : "⤢",
        () => size.toggle(place),
        "secondary",
        size.isWide ? labels.windowNarrow : labels.windowWide
      ),
    ];
  };
  const spotlight = createSpotlight(services, {
    chat: () => frame?.chat,
    shown(open) {
      if (open) {
        wasOpen = true;
        emit("show");
        handlers.opened();
      } else {
        emit("hide");
        handlers.closed();
      }
    },
    thread,
  });
  const embedded = createEmbeddedComposer(
    services,
    () => frame?.chat,
    (id) =>
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      go({
        id,
        origin: "Full Page continue conversation",
        view: "conversation",
      })
  );
  const sidePanel = createSidePanel(services, () => frame?.chat.close());
  const isOpen = () =>
    layout.name === "spotlight"
      ? spotlight.isOpen
      : (frame?.chat.isOpen ?? false);
  const views = createViews(services, loads, {
    ...handlers,
    cards,
    leaveConversation: () => thread.logNew(),
    previous: () => routes.at(-2),
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    redraw: () => redraw(["checklist", "tasks"]),
  });

  /** Go back to what the visitor came from. */
  const leave = () => {
    const previous = routes.at(-2);
    if (previous) {
      routes = routes.slice(0, -2);
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      go(previous, { back: true });
    }
  };
  const product = createProductView(services, thread.carousel, leave);

  let typing: { again?: Fields } | undefined;
  /** Tell that the visitor uses the composer, at most once in a second. */
  const announceTyping = () => {
    const route = current();
    if (route?.view !== "conversation") {
      return;
    }
    const id = thread.current ?? route.id;
    const event = { conversationId: id === "new" ? undefined : id };
    if (typing) {
      typing.again = event;
      return;
    }
    const turn = (facts: Fields) => {
      typing = {};
      publish("UserIsTyping", facts);
      later(signal, typingInterval, () => {
        const next = typing?.again;
        typing = undefined;
        if (next) {
          turn(next);
        }
      });
    };
    turn(event);
  };

  const voiceCall = createVoiceCall(services, {
    ended(id) {
      const route: Route = id
        ? { id, origin: callOrigin, view: "conversation" }
        : { view: "conversation" };
      routes = routes.slice(0, -1);
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      go(route, { back: true });
    },
    show(...nodes) {
      frame?.footer.replaceChildren();
      frame?.chat.showSheet(...nodes);
    },
  });
  /** A call can only start a new conversation. */
  const placeCall = () => {
    if (frame) {
      frame.call.hidden = !(
        data.features.fin_voice === true &&
        !layout.inline &&
        layout.name !== "spotlight" &&
        voiceSupported() &&
        thread.current === "new" &&
        !frame.chat.composer.value
      );
    }
  };
  const onInput = (text: string) => {
    announceTyping();
    thread.input(text);
    placeCall();
  };

  const launcherShown = () => {
    const { hide_default_launcher: hidden } = settings();
    const { name } = layout;
    if (
      options.launcher === false ||
      (name !== "widget" && name !== "side_panel") ||
      layout.entry()
    ) {
      return false;
    }
    return isFlag(hidden)
      ? !hidden
      : name === "side_panel" || data.launcher.show_launcher === true;
  };
  const position = () => {
    const given = settings();
    const { launcher } = data;
    const side = textOf(given.alignment) ?? textOf(launcher.alignment);
    return {
      horizontal:
        numberOf(given.horizontal_padding) ??
        numberOf(launcher.horizontal_padding) ??
        20,
      side: side === "left" ? ("left" as const) : ("right" as const),
      vertical:
        numberOf(given.vertical_padding) ??
        numberOf(launcher.vertical_padding) ??
        20,
    };
  };

  const sendFiles = async (files: readonly File[]) => {
    const allowed = listOf(
      fieldsOf(data.open.attachment_settings).conversation_upload_extensions
    ).map(idOf);
    for (const file of files) {
      const extension = file.name.split(".").at(-1)?.toLowerCase() ?? "";
      const uploaded =
        allowed.length && !allowed.includes(extension)
          ? undefined
          : // oxlint-disable-next-line no-await-in-loop -- Each step waits for the one before.
            await uploadFile(services, file);
      if (uploaded) {
        frame?.chat.setNotice("");
        void thread.send([
          // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
          {
            type: "attachmentList",
            attachments: [uploaded],
          },
        ]);
      } else {
        frame?.chat.setNotice(labels.formError);
      }
    }
  };

  const retry = async (view?: string) => {
    const route = current();
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    if ((await start(view)) && route) {
      routes = routes.slice(0, -1);
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      go(route, { back: true });
    }
  };
  /** Tell the service about the visit. The visitor can repeat a failed attempt. */
  const start = async (view?: string) => {
    opening = loads.open(view);
    const ready = await opening;
    if (ready || signal.aborted || !frame?.chat.isOpen) {
      return ready;
    }
    sequence += 1;
    thread.close();
    frame.footer.replaceChildren();
    frame.chat.showSheet(
      element("p", { role: "alert" }, labels.openFailed),
      button(
        labels.retry,
        () => {
          void retry(view);
        },
        "primary"
      )
    );
    return ready;
  };

  /** The view to tell the service about when the messenger opens. */
  const viewOf = (route: Route | undefined) => {
    const known = route?.view === "conversation";
    if (layout.inline || textOf(settings().entry_selector)) {
      return known ? conversationView(route.id) : `/${route?.view ?? "home"}`;
    }
    if (
      known &&
      (route.origin === "Notification Click" || route.origin === reopenOrigin)
    ) {
      return conversationView(route.id);
    }
    return wasOpen ? reopened : undefined;
  };
  /** Stay at the conversation that was created here. */
  const keepConversation = () => {
    const route = current();
    const { current: id } = thread;
    if (route?.view === "conversation" && id && id !== "new") {
      routes = [
        ...routes.slice(0, -1),
        { id, origin: reopenOrigin, view: "conversation" },
      ];
    }
  };
  /** Load the other views after the one that the visitor waits for. */
  const prefetch = async (visit: Promise<boolean>) => {
    await visit;
    if (signal.aborted) {
      return;
    }
    await loads.prefetch();
    if (!signal.aborted) {
      embedded.offer();
    }
  };
  const startTracing = () => {
    later(signal, tracingDelay, () => {
      session.state.tracing = true;
    });
  };
  const createFrame = (parent: Element | null): Frame => {
    const given = settings();
    const text = textOf(given.launcher_text);
    const { inline, name: form } = layout;
    const chat = createChat({
      id: "ownside-intercom",
      labels: {
        attach: labels.attach,
        back: labels.back,
        close: labels.close,
        closePanel: labels.closeWindow,
        formError: labels.formError,
        message: labels.message,
        open: labels.open,
        placeholder: textOf(given.composer_placeholder) ?? labels.placeholder,
        send: labels.send,
        submit: labels.submit,
        typing: labels.typing,
        unread: labels.unread,
      },
      launcher: launcherShown(),
      ...(text && { launcherText: text }),
      onAction: (message, action) => thread.act(message, action),
      onBack: leave,
      onClose() {
        if (form === "spotlight") {
          thread.close();
          return;
        }
        announceTyping();
        analytics({ name: "Closed Messenger" });
        voiceCall.leave();
        frame?.search.close();
        frame?.voice.discard();
        product.leave();
        keepConversation();
        thread.close(true);
        sequence += 1;
        emit("hide");
        if (form === "side_panel") {
          sidePanel.setOpen(false);
        }
        handlers.moved(current() ?? { view: "home" }, false);
        handlers.closed();
      },
      onCloseRequest() {
        if (form === "spotlight") {
          spotlight.collapse();
          return true;
        }
        const view = current()?.view ?? "home";
        metrics.add(
          ["clicked", "close_button"],
          // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
          {
            space_opened: isTab(view) ? view : "home",
            source: "close_button",
          }
        );
        return false;
      },
      onField: (message, value) => {
        void thread.answer(message, value);
      },
      onFiles: (files) => {
        void sendFiles(files);
      },
      onInput,
      onLauncher() {
        // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
        toggle(false);
        return true;
      },
      onOpen() {
        if (form === "spotlight") {
          return;
        }
        const view = viewOf(current());
        wasOpen = true;
        analytics({ name: "Opened Messenger" });
        emit("show");
        if (form === "side_panel") {
          sidePanel.setOpen(true);
        }
        handlers.opened();
        startTracing();
        void prefetch(start(view));
      },
      onSend: (message) => {
        // Sending empties the composer, which counts as typing too.
        announceTyping();
        void thread.sendText(message, true);
      },
      position: position(),
      ...(parent && { parent }),
      styles: viewStyles + layoutStyles,
      theme: themeOf(given, data.launcher),
      title: textOf(data.app.name) ?? "",
      zIndex: layerOf(given, data.launcher),
    });
    chat.setUnread(unread);
    if (form !== "widget") {
      chat.host.element.dataset.layout = inline ? "inline" : form;
      chat.addHeaderTool(
        button(labels.newConversation, () => {
          // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
          go({ view: "conversation" });
        })
      );
      chat.addHeaderTool(
        button(labels.messages, () => {
          // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
          go({ view: "messages" });
        })
      );
    }
    chat.setClosable(!inline);
    const search = createConversationSearch(services, chat.messages.element);
    const menu = createConversationMenu(services, {
      fail: chat.setNotice,
      search: search.open,
      size,
      thread,
    });
    menu.refresh(false);
    chat.addHeaderTool(menu.element);
    const expander = element("div", {});
    chat.addHeaderTool(expander);
    const gifs = addGifPicker(services, chat.composer, (block) => {
      void thread.send([block]);
    });
    const voice = addVoiceNotes(services, chat.composer, chat.setNotice);
    const call = chat.composer.addTool(labels.callStart, "☎", () =>
      voiceCall.start()
    );
    // SAFETY: The composer was just added to the footer of the panel.
    const footer = chat.composer.element.parentElement as HTMLElement;
    const tools = [
      ...(form === "spotlight"
        ? [spotlight.offers, spotlight.meeting, spotlight.nudge]
        : []),
      thread.cart.element,
      ...footer.children,
    ];
    chat.messages.element.addEventListener("click", (event) => {
      if (event.target instanceof Element) {
        thread.cart.follow(event.target, event);
      }
    });
    footer.replaceChildren();
    return { call, chat, expander, footer, gifs, menu, search, tools, voice };
  };
  /** Draw the window. A layout inside the page needs its element. */
  const show = () => {
    const parent = layout.inline ? layout.container() : null;
    if (!frame && (parent || !layout.inline)) {
      drawn = layout.key;
      frame = createFrame(parent);
      if (layout.name === "side_panel") {
        sidePanel.attach(frame.chat);
      } else if (layout.name === "spotlight") {
        spotlight.attach(frame.chat);
      }
    }
    return frame;
  };
  signal.addEventListener(
    "abort",
    () => {
      frame?.chat.dispose();
      frame = undefined;
    },
    { once: true }
  );

  const place = (route: Route, drawing: Drawing) => {
    shownConversation = undefined;
    if (!frame) {
      return;
    }
    const { chat, footer } = frame;
    footer.replaceChildren();
    const name = textOf(data.app.name) ?? "";
    chat.setHeading(drawing.title ?? name);
    chat.setBack(routes.length > 1);
    if ("form" in drawing) {
      chat.showForm({
        fields: drawing.form.fields,
        onSubmit: drawing.form.submit,
        submitLabel: labels.createTicket,
      });
      return;
    }
    const { activeElement } = chat.host.root;
    chat.showSheet(
      ...drawing.nodes,
      ...(data.app.show_powered_by === true && route.view === "home"
        ? [element("p", { class: "powered" }, labels.poweredBy)]
        : []),
      ...(isTab(route.view) && layout.name === "widget"
        ? drawTabs(services, route.view, (view) => {
            // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
            go({ inner: true, view });
          })
        : [])
    );
    if (activeElement && !activeElement.isConnected) {
      // The visitor used a control of the old view. Keep the focus inside.
      chat.host.root.querySelector<HTMLElement>("[role=dialog]")?.focus();
    }
  };

  /** Show a page of an app over the conversation that holds its card. */
  const showApp = (route: Extract<Route, { view: "sheet" }>) => {
    covered = true;
    sequence += 1;
    const visit = sequence;
    const isShown = () => visit === sequence && !signal.aborted;
    if (route.sheet.conversation !== null) {
      thread.logNew();
      metrics.add(["viewed", "home"]);
      thread.logMessages();
    }
    place(route, {
      nodes: drawSheet(services, route.sheet, {
        close() {
          if (isShown()) {
            leave();
          }
        },
        saved: cards.put,
        setTitle(title) {
          if (isShown()) {
            frame?.chat.setHeading(title);
          }
        },
      }),
    });
  };
  const showSheet = async (
    route: Exclude<Route, { view: "conversation" }>,
    announce: boolean,
    /** The list holds what the visitor just saw. */
    within: boolean
  ) => {
    if (route.view === "attachments") {
      covered = true;
      sequence += 1;
      const visit = sequence;
      frame?.chat.showSheet(element("p", { role: "status" }, labels.loading));
      frame?.footer.replaceChildren();
      const nodes = await drawAttachments(services, route.id);
      if (visit === sequence && !signal.aborted) {
        place(route, { nodes, title: labels.attachments });
      }
      return;
    }
    if (route.view === "sheet") {
      showApp(route);
      return;
    }
    // The conversation stays open behind a product that it shows.
    if (route.view === "product") {
      sequence += 1;
      place(route, {
        nodes: product.draw(route),
        title: labels.product,
      });
      return;
    }
    thread.close();
    sequence += 1;
    const step = sequence;
    if (!frame) {
      return;
    }
    const { chat, footer } = frame;
    footer.replaceChildren();
    chat.showSheet(element("p", { role: "status" }, labels.loading));
    const drawing = await views.visit(route, announce, within);
    if (step === sequence && !signal.aborted) {
      const conversation = shownConversation;
      place(route, drawing ?? views.empty());
      if (!drawing) {
        // Intercom stays where it was when content is missing.
        shownConversation = conversation;
      }
    }
  };
  const openConversation = async (
    id: string,
    origin?: string,
    linked = false
  ) => {
    await thread.open(id, origin, { fromProduct: product.isOpen, linked });
    product.leave();
  };
  const showConversation = (
    { chat, footer, gifs, tools, voice }: Frame,
    route: Extract<Route, { view: "conversation" }>,
    {
      implicit,
      inner,
      returned,
    }: {
      implicit: boolean;
      inner: boolean;
      /** The visitor was at a product of this conversation. */
      returned: boolean;
    }
  ) => {
    sequence += 1;
    const known = data.conversations.get(route.id ?? "") ?? {};
    const author = authorName(fieldsOf(lastAdminPart(known)?.author));
    chat.showMessages();
    footer.replaceChildren(...tools);
    gifs.hide();
    const allowed = fieldsOf(data.open.attachment_settings);
    gifs.setVisible(allowed.conversation_gifs_enabled !== false);
    chat.composer.setAttachVisible(
      allowed.conversation_files_enabled !== false
    );
    voice.refresh();
    chat.setHeading(author || (textOf(data.app.name) ?? ""));
    chat.setBack(routes.length > 1);
    shownConversation = route.id;
    placeCall();
    if (route.id) {
      if (thread.current === route.id && chat.isOpen && returned) {
        thread.resume();
        product.leave();
      } else {
        void openConversation(route.id, route.origin, route.linked);
      }
      announceTyping();
    } else {
      if (
        layout.name !== "widget" &&
        layout.name !== "spotlight" &&
        inner &&
        !route.article &&
        thread.current === "new"
      ) {
        chat.composer.setValue(route.text ?? chat.composer.value);
      } else {
        thread.openNew(route.text, {
          inner,
          skipsTopics: route.skipsTopics === true,
          ...(route.article && { article: route.article }),
        });
      }
      product.leave();
      announceTyping();
      placeCall();
      if (!implicit) {
        void loads.newConversation();
      }
    }
  };

  /** Only the widget has a home and other tabs to go back to. */
  const routesTo = (route: Route, back: boolean): Route[] => {
    if (layout.name === "widget") {
      const parents: Route[] =
        (frame?.chat.isOpen || back) && !waiting ? routes : [{ view: "home" }];
      return isTab(route.view) ? [route] : [...parents, route];
    }
    return route.view === "conversation" || isTab(route.view)
      ? [route]
      : [...routes, route];
  };
  const reportLeft = (route: Route) => {
    if (isTab(route.view)) {
      return;
    }
    metrics.add(["viewed", "home"]);
    logHomeCards(services);
    if (route.view === "conversation" && !route.id) {
      metrics.add(["clicked", "new_conversation", "messenger", "home"]);
    }
  };
  /** Only the widget has a home. An article knows the chat that it covers. */
  const landing = (route: Route): Route => {
    if (layout.name !== "widget" && route.view === "home") {
      return { view: "conversation" };
    }
    const from = current();
    const over = frame?.chat.isOpen
      ? thread.current
      : from?.view === "conversation" && from.id;
    return route.view === "article" && !route.browse && over
      ? { ...route, over }
      : route;
  };
  /**
   * The small field shows a conversation that the visitor did not ask for as a
   * preview. For anything else it becomes the whole window.
   */
  const peeks = (route: Route, visitor: boolean) => {
    if (layout.name !== "spotlight") {
      return false;
    }
    if (
      route.view !== "conversation" ||
      !route.id ||
      visitor ||
      spotlight.isOpen
    ) {
      spotlight.expand();
      return false;
    }
    void thread.peek(route.id);
    return true;
  };
  /** Show a view, and report the chat that was there when the messenger closed. */
  const showNext = async (
    route: Exclude<Route, { view: "conversation" }>,
    announce: boolean,
    from: Route | undefined
  ) => {
    const within =
      (route.view === "messages" && seen?.view === "conversation") ||
      (route.view === "news" && seen?.view === "news-item");
    seen = route;
    const leaves = from?.view === "conversation" && Boolean(from.id);
    if (leaves && (route.view === "messages" || route.view === "news-item")) {
      thread.logNew();
    }
    if (leaves && (route.view === "article" || isTab(route.view))) {
      thread.revisit(from.id ?? "", route.view === "article");
    }
    await showSheet(route, announce, within);
    if (leaves && isTab(route.view) && !signal.aborted) {
      thread.logNew();
    }
  };
  const enter = (from: Route | undefined, route: Route, implicit: boolean) => {
    if (route.view !== "conversation") {
      return;
    }
    if (!implicit) {
      // The next answer of the service says who replies in this conversation.
      services.session.state.interaction = "unknown";
    }
    if (from?.view === "conversation") {
      size.reset();
    }
  };
  const go = (
    wanted: Route,
    {
      announce = false,
      back = false,
      implicit = false,
      quiet = false,
      visitor = true,
    }: GoOptions = {}
  ) => {
    const target = show();
    if (!target) {
      return;
    }
    const { chat } = target;
    const route = landing(wanted);
    const left = !back && atHome();
    const from = current();
    const inside = product.isOpen || covered;
    covered = false;
    enter(from, route, implicit);
    target.search.close();
    routes = routesTo(route, back);
    waiting = false;
    const inner = chat.isOpen;
    if (inner && left) {
      reportLeft(route);
    }
    if (!inner) {
      if (quiet) {
        return;
      }
      reopened = back || !from ? pathOf(route) : openingPath(route, from);
      chat.open(visitor);
    }
    if (peeks(route, visitor)) {
      return;
    }
    handlers.moved(route, true);
    if (route.view === "conversation") {
      seen = route;
      showConversation(target, route, {
        implicit,
        inner,
        returned: inside,
      });
    } else {
      embedded.expand("submit");
      void showNext(route, announce, inner || back ? undefined : from);
    }
    target.menu.refresh(route.view === "conversation");
    widen();
  };

  const redraw = (names: readonly Route["view"][]) => {
    const route = current();
    if (
      !route ||
      route.view === "attachments" ||
      route.view === "conversation" ||
      route.view === "product" ||
      route.view === "sheet" ||
      !names.includes(route.view) ||
      !frame?.chat.isOpen
    ) {
      return;
    }
    const drawing = views.again(route);
    if (drawing) {
      place(route, drawing);
    }
  };

  const firstTab = (): Route => {
    if (layout.name !== "widget") {
      return { view: "conversation" };
    }
    const wanted = idOf(fieldsOf(data.ping.open_config).open_to);
    return { view: isTab(wanted) ? wanted : "home" };
  };
  const logHomeLeft = (home: boolean) => {
    if (home) {
      logHomeCards(services);
      metrics.add(["viewed", "home"]);
    }
  };

  /** Open where the visitor left. */
  const open = (visitor: boolean, announce: boolean) => {
    const last = routes;
    const route = last.at(-1) ?? firstTab();
    if (frame?.chat.isOpen) {
      return;
    }
    if (layout.name === "spotlight") {
      const target = show();
      const chat = target?.chat;
      target?.footer.replaceChildren(...target.tools);
      chat?.open();
      spotlight.rest();
      if (route.view === "conversation" && route.id) {
        void thread.peek(route.id);
      } else {
        thread.openNew();
        chat?.showMessages();
      }
      return;
    }
    routes = last.slice(0, -1);
    go(route, {
      announce,
      back: true,
      implicit: layout.name === "side_panel",
      visitor,
    });
  };
  /** Open the widget for content that is on its way. */
  const wait = () => {
    if (layout.name !== "widget") {
      go({ view: "home" });
      return;
    }
    const target = show();
    if (!target || target.chat.isOpen) {
      return;
    }
    waiting = true;
    reopened = undefined;
    routes = [];
    target.footer.replaceChildren();
    target.chat.open();
    target.chat.showSheet(element("p", { role: "status" }, labels.loading));
  };
  /** The topics of the workspace are reported before the view. */
  const showSpotlight = async () => {
    await loads.open();
    if (!signal.aborted) {
      metrics.add(["viewed", "messages", "messenger", "fin-messenger"]);
    }
  };
  /** Put a layout on the page that is there without a launcher. */
  const mount = () => {
    if (layout.name === "spotlight") {
      open(false, false);
      startTracing();
      void showSpotlight();
      void loads.prefetch();
      return;
    }
    if (!show()) {
      // The page has no place for it, but its handlers hear that it opened.
      emit("show");
      void loads.open();
      void loads.newConversation();
      return;
    }
    metrics.add(["viewed", "full_page_messenger", "messenger", "layout"]);
    if (frame) {
      embedded.attach(frame.chat);
    }
    void loads.open();
    open(false, false);
    embedded.draw();
  };
  const unmount = () => {
    frame?.chat.dispose();
    frame = undefined;
    thread.close();
    routes = [];
    sequence += 1;
  };
  const toggle = (custom: boolean) => {
    const shownBefore = frame?.chat.isOpen ?? false;
    const home = atHome();
    const view = current()?.view ?? firstTab().view;
    const own = shownBefore
      ? // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        {
          space_opened: view,
          is_messenger_open: true,
        }
      : // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        {
          is_messenger_open: false,
          is_custom_launcher: false,
          space_opened: `/${view}`,
        };
    const facts = custom
      ? // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        {
          is_messenger_open: shownBefore,
          is_custom_launcher: true,
        }
      : own;
    metrics.add(["clicked", "launcher", "in_app"], facts);
    if (shownBefore) {
      frame?.chat.close();
      logHomeLeft(home);
    } else {
      open(true, true);
    }
  };

  document.addEventListener(
    "click",
    (event) => {
      const selector = launcherSelector(settings());
      const { target } = event;
      if (!selector || !(target instanceof Element)) {
        return;
      }
      try {
        if (!target.closest(selector)) {
          return;
        }
      } catch {
        // The page gave a selector that is not valid.
        return;
      }
      event.preventDefault();
      toggle(true);
    },
    { signal }
  );

  /** The first view of the widget after another layout. */
  const leaveFullPage = async () => {
    void loads.prefetch();
    await Promise.all([loads.home(), loads.help(), loads.news()]);
    if (!signal.aborted && layout.name === "widget") {
      metrics.add(["viewed", "home"]);
      metrics.add(["viewed", "home"]);
      logHomeCards(services);
    }
  };

  return {
    /** Start a conversation with a message that was written elsewhere. */
    async compose(
      text: string,
      files: readonly File[],
      allowed: () => Promise<boolean>
    ) {
      if (text) {
        reportTyped(metrics);
      }
      await allowed();
      if (signal.aborted) {
        return;
      }
      go({ view: "conversation" });
      await opening;
      if (text) {
        await thread.sendText(text, true, { reported: true });
      }
      if (files.length) {
        await sendFiles(files);
      }
    },
    /** Apply launcher and position settings, and draw the launcher if wanted. */
    configure() {
      const visible = launcherShown();
      drawn ??= layout.key;
      if (!frame && visible) {
        show();
      }
      frame?.chat.setLauncherVisible(visible);
      frame?.chat.setPosition(position());
      frame?.chat.setTheme(themeOf(settings(), data.launcher));
      frame?.chat.host.setLayer(layerOf(settings(), data.launcher));
    },
    embedded,
    /** Change the layout when the page or the workspace asks for another one. */
    follow() {
      const next = layout.key;
      if (drawn === undefined || next === drawn) {
        return;
      }
      const { isOpen: visible = false } = frame?.chat ?? {};
      const { current: id } = thread;
      reportLoaded(services, id && id !== "new" ? { conversationId: id } : {});
      if (layout.inline) {
        reportContainer(services);
      }
      drawn = next;
      unmount();
      layout.drawn();
      if (layout.inline || layout.name === "spotlight") {
        mount();
        return;
      }
      if (visible) {
        emit("hide");
      }
      handlers.closed();
      this.configure();
      void leaveFullPage();
    },
    go,
    hide() {
      const home = atHome();
      metrics.add(["closed", "messenger", "messenger", "from_api"]);
      if (!frame?.chat.isOpen) {
        return;
      }
      if (layout.name === "spotlight") {
        spotlight.hide();
        keepConversation();
      }
      frame.chat.close();
      logHomeLeft(home);
      if (layout.inline) {
        // The messenger stays in the page, so it opens again.
        open(false, false);
      }
    },
    get isOpen() {
      return isOpen();
    },
    mount,
    open,
    refresh: () => redraw(["checklist", "home", "messages", "tasks"]),
    /** Read the home view again while the visitor looks at it. */
    async renewHome() {
      if (frame?.chat.isOpen && atHome()) {
        await loads.home();
        redraw(["home"]);
        logHomeCards(services);
      }
    },
    setNotice: (text: string) => frame?.chat.setNotice(text),
    setUnread(count: number) {
      unread = count;
      frame?.chat.setUnread(count);
    },
    shown: () => shownConversation,
    sidePanel,
    thread,
    wait,
    get wasOpen() {
      return wasOpen;
    },
  };
};

export type Messenger = ReturnType<typeof createMessenger>;
