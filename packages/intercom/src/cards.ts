import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import { safeLink } from "@ownside/widget/urls";

import { drawCardParts, startValues } from "./card-parts.js";
import { idOf, partsOf, rowsOf } from "./data.js";
import { conversationView } from "./paths.js";
import type { Services } from "./services.js";
import { button, row } from "./ui.js";

/** A page of an app that opens over the messenger. */
export interface SheetRequest {
  /** Control of the card that opens it. */
  component: string;
  /** The conversation that shows the card, or null on the home view. */
  conversation: string | null;
  uri: string;
  url: string;
  values: Fields;
}
export interface CardHandlers {
  openSheet: (request: SheetRequest) => void;
  startTour: (id: string) => void;
}

interface CardState {
  /** The card as the service gave it last. */
  app: Fields;
  /** The conversation that shows the card, or null on the home view. */
  conversation: string | null;
  /** Problem that the visitor can solve by trying again. */
  failed: boolean;
  /** Text of the card that the conversation holds. */
  given: string;
  node: HTMLElement;
  /** Object that the conversation holds. A new one can have other live content. */
  source: Fields;
  uri: string;
  values: Map<string, Value>;
  waiting: boolean;
}

const cardType = "messengerCard";
const ticketType = "createTicketCard";
const popup = { features: "width=510, height=500", name: "VideoCallPopup" };
/** Whether a message holds cards of apps or of ticket forms. */
export const hasApps = (part: Fields) =>
  rowsOf(part.blocks).some(
    ({ type }) => type === cardType || type === ticketType
  );
const uriOf = (app: Fields) => textOf(app.uri) ?? textOf(app.fallback_url);
const contentOf = (app: Fields) => {
  const { content } = fieldsOf(app.canvas);
  return content ? rowsOf(fieldsOf(content).components) : undefined;
};
const isArticle = (component: string, { features }: Services["data"]) =>
  component === "article-link" ||
  (features.article_sheets_open_as_article_links === true &&
    component.startsWith("article-link-"));

/** Cards of apps from the workspace. The server of the app decides what they hold. */
export const createCards = (
  services: Services,
  { openSheet, startTour }: CardHandlers
) => {
  const { analytics, data, labels, layout, metrics, navigate, openLink } =
    services;
  const { publish, session, signal } = services;
  const states = new Map<string, CardState>();
  /** Cards that were reported since the visitor opened the conversation. */
  const viewed = new Set<string>();
  const holders = new Map<string, HTMLElement>();
  let opened: Window | null = null;

  const factsOf = ({ app, conversation, uri }: CardState): Fields => {
    const { messenger_app_id: id } = app;
    return {
      conversation_id: conversation,
      messenger_app_id: textOf(id) === undefined ? id : Number(id),
      messenger_card_uri: uri,
    };
  };
  const placeOf = ({ conversation }: CardState) =>
    conversation === null ? "home-screen" : "conversation";

  const openArticle = async (url: string, app: Fields) => {
    const stored = fieldsOf(fieldsOf(app.canvas).stored_data);
    if (layout.inline || layout.name === "spotlight") {
      openLink(url);
      return;
    }
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    const answer = await session.read("/articles/url", {
      url,
      help_center_id: stored.help_center_id,
    });
    if (signal.aborted) {
      return;
    }
    if (answer?.id) {
      navigate({
        browse: false,
        found: answer,
        id: idOf(answer.id),
        linked: true,
        view: "article",
      });
    } else {
      openLink(url);
    }
  };
  /** Apps start calls in a small window, which stays the same one. */
  const openWindow = (address: string) => {
    const url = safeLink(address);
    if (!url) {
      openLink(address);
    } else if (opened && !opened.closed) {
      opened.focus();
    } else {
      opened = window.open(url, popup.name, popup.features);
      if (opened) {
        opened.opener = null;
      }
    }
  };

  const draw = (state: CardState) => {
    const { app, node, waiting } = state;
    const parts = contentOf(app);
    const root = node.getRootNode();
    const active = root instanceof ShadowRoot ? root.activeElement : null;
    const wasInside = node.contains(active);
    if (!parts) {
      node.replaceChildren(
        state.failed
          ? button(labels.retry, () => {
              // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
              void load(state);
            })
          : element("p", { role: "status" }, labels.loading)
      );
      return;
    }
    node.replaceChildren(
      ...drawCardParts(parts, {
        // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
        act: (part, verb) => act(state, part, verb),
        busy: waiting,
        focused: (part, kind) =>
          metrics.add(["focused", kind, "messenger_card", "conversation"], {
            ...factsOf(state),
            component_id: idOf(part.id),
          }),
        labels,
        openLink,
        values: state.values,
      }),
      ...(state.failed
        ? [element("p", { role: "alert" }, labels.formError)]
        : [])
    );
    if (wasInside && !waiting) {
      node
        .querySelector<HTMLElement>("button:enabled,input:enabled")
        ?.focus({ preventScroll: true });
    }
  };
  const fill = (state: CardState, app: Fields) => {
    state.app = app;
    state.failed = false;
    state.waiting = false;
    state.values = startValues(contentOf(app) ?? [], state.values);
    draw(state);
  };
  /** Read content that the service does not send with the card. */
  const load = async (state: CardState) => {
    const canvas = fieldsOf(state.app.canvas);
    state.failed = false;
    if (!canvas.content) {
      draw(state);
    }
    const answer = await session.read("/messenger_cards/content", {
      canvas_id: canvas.id,
      uri: state.uri,
    });
    if (signal.aborted) {
      return;
    }
    if (!answer?.content) {
      state.failed = true;
      draw(state);
      return;
    }
    const { content } = answer;
    const known = JSON.stringify(fieldsOf(state.app.canvas).content);
    if (known !== JSON.stringify(content)) {
      fill(state, { ...state.app, canvas: { ...canvas, content } });
    }
  };
  /** Take over a card that the service changed, wherever it is shown. */
  const put = (uri: string, answer: Fields) => {
    for (const state of states.values()) {
      if (state.uri === uri) {
        fill(state, { ...state.app, ...answer });
        if (!contentOf(state.app)) {
          void load(state);
        }
      }
    }
  };
  const submit = async (state: CardState, component: string) => {
    state.waiting = true;
    state.failed = false;
    draw(state);
    const answer = await session.read("/messenger_cards", {
      action_id: component,
      uri: state.uri,
      values: JSON.stringify(Object.fromEntries(state.values)),
    });
    if (signal.aborted) {
      return;
    }
    if (!answer) {
      state.waiting = false;
      state.failed = true;
      draw(state);
      return;
    }
    analytics({
      facts: {
        "App Name": answer.app_package_name ?? state.app.app_package_name,
        Location: state.conversation === null ? "Home" : "Conversation",
      },
      name: answer.completed ? "Completed App Flow" : "Interacted with App",
    });
    publish("MessengerCardUpdated", { cardUri: state.uri });
    put(state.uri, answer);
  };

  const act = (
    state: CardState,
    part: Fields,
    verb: "clicked" | "submitted"
  ) => {
    const action = fieldsOf(part.action);
    const component = idOf(action.id ?? part.id);
    const url = textOf(action.url) ?? "";
    const facts = factsOf(state);
    if (state.waiting) {
      return;
    }
    metrics.add([verb, "messenger_app", "messenger", placeOf(state)], {
      ...facts,
      action_type: action.type,
      component_id: component,
    });
    if (action.type === "url" && url) {
      openLink(url);
    } else if (action.type === "open_window" && url) {
      openWindow(url);
    } else if (action.type === "submit" && component) {
      void submit(state, component);
    } else if (action.type === "start_tour" && component) {
      startTour(component);
    } else if (action.type === "sheet" && url) {
      metrics.add(["viewed", "messenger_sheet", "messenger", placeOf(state)], {
        ...facts,
        component_id: component,
        url,
      });
      if (isArticle(component, data)) {
        void openArticle(url, state.app);
      } else {
        openSheet({
          component,
          conversation: state.conversation,
          uri: state.uri,
          url,
          values: Object.fromEntries(state.values),
        });
      }
    }
  };

  /** Element of a card. It stays the same one, so that text and focus stay too. */
  const nodeOf = (key: string, app: Fields, conversation: string | null) => {
    const given = JSON.stringify(app);
    const known = states.get(key);
    const state = known ?? {
      app,
      conversation,
      failed: false,
      given: "",
      node: element("div", { class: "rich app" }),
      source: {},
      uri: uriOf(app) ?? "",
      values: new Map<string, Value>(),
      waiting: false,
    };
    states.set(key, state);
    if (state.source !== app) {
      state.source = app;
      if (state.given !== given) {
        state.given = given;
        const before = contentOf(state.app);
        const canvas = fieldsOf(app.canvas);
        const kept =
          known && before && !canvas.content
            ? { ...canvas, content: fieldsOf(state.app.canvas).content }
            : canvas;
        fill(state, { ...app, canvas: kept });
      }
      if (!contentOf(app)) {
        void load(state);
      }
    }
    return state.node;
  };

  /** Card that opens the form for a ticket. */
  const ticketRow = (block: Fields, conversation: Fields) => {
    const type = fieldsOf(block.ticket_type);
    const ended =
      data.features.disable_tickets_after_conversation_end === true &&
      conversation.prevent_end_user_replies === true &&
      conversation.state === "state_closed";
    const node = row(
      textOf(block.title) ?? "",
      textOf(block.ticket_type_title),
      () => {
        metrics.add(
          ["clicked", "create_ticket_form", "messenger", "conversation"],
          { ticket_type_id: block.ticket_type_id }
        );
        navigate({
          conversation: idOf(block.conversation_id),
          id: idOf(block.ticket_type_id),
          view: "ticket-form",
        });
      }
    );
    node.disabled =
      block.state === "disabled" ||
      type.archived === true ||
      fieldsOf(conversation.ticket).id !== undefined ||
      ended;
    return node;
  };

  const report = (id: string, { uri }: { uri: string }, app: Fields) => {
    metrics.add(
      ["viewed", "messenger_app_card", "messenger", conversationView(id)],
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      {
        messenger_card_uri: uri,
        messenger_app_id: app.messenger_app_id,
        conversation_id: id,
      }
    );
  };

  return {
    /** Everything from apps in one message, or nothing. */
    body(part: Fields, conversation: Fields) {
      const id = idOf(conversation.id);
      const blocks = rowsOf(part.blocks);
      const nodes = blocks.flatMap((block, index) => {
        if (block.type === ticketType) {
          return [ticketRow(block, conversation)];
        }
        return block.type === cardType && uriOf(block)
          ? [nodeOf(`${idOf(part.id)}:${index}`, block, id)]
          : [];
      });
      if (!nodes.length) {
        return;
      }
      const key = idOf(part.id);
      const holder = holders.get(key) ?? element("div", { class: "apps" });
      holders.set(key, holder);
      const same =
        nodes.length === holder.children.length &&
        nodes.every((node, index) => holder.children[index] === node);
      if (!same) {
        holder.replaceChildren(...nodes);
      }
      return holder;
    },
    /** Element of a card on the home view. */
    home: (app: Fields, index: number) => nodeOf(`home:${index}`, app, null),
    put,
    /** Report the cards of a conversation: all of them, or only new ones. */
    report(conversation: Fields, all: boolean) {
      const id = idOf(conversation.id);
      if (all) {
        viewed.clear();
      }
      for (const part of partsOf(conversation)) {
        for (const [index, block] of rowsOf(part.blocks).entries()) {
          const key = `${id}:${idOf(part.id)}:${index}`;
          const uri = uriOf(block);
          if (block.type === cardType && uri && !viewed.has(key)) {
            viewed.add(key);
            report(id, { uri }, block);
          }
        }
      }
    },
  };
};

export type Cards = ReturnType<typeof createCards>;
