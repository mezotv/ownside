import { quietly } from "@ownside/core/async";
import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import type { FormField } from "@ownside/widget/form";

import { blocksText } from "./blocks.js";
import type { Cards } from "./cards.js";
import {
  authorName,
  idOf,
  orderedConversations,
  partsOf,
  rowsOf,
  triggers,
  upsertRow,
} from "./data.js";
import { codeOf, reportFailure } from "./errors.js";
import {
  drawArticle,
  drawCollection,
  drawHelp,
  sourceOf,
} from "./help-view.js";
import { drawHome, logHomeCards } from "./home-view.js";
import { hasSpace } from "./loads.js";
import type { Loads } from "./loads.js";
import { drawNews, drawNewsItem } from "./news-view.js";
import type { Route, Services } from "./services.js";
import { drawTasks, markTask, reportChecklist } from "./tasks-view.js";
import {
  drawTicket,
  drawTickets,
  ticketFields,
  ticketValues,
} from "./tickets-view.js";
import { button, row } from "./ui.js";

const emailField = "email";

/** The page may name content by number, and gets the same value back. */
const numeric = (id: string) => (/^\d+$/u.test(id) ? Number(id) : id);

export type SheetRoute = Exclude<
  Route,
  | { view: "attachments" }
  | { view: "conversation" }
  | { view: "product" }
  | { view: "sheet" }
>;
export interface TicketForm {
  fields: FormField[];
  submit: (values: Record<string, string>) => Promise<void>;
}
/** What a view shows. A form replaces the sheet. */
export type Drawing =
  | { nodes: Node[]; title?: string }
  | { form: TicketForm; title?: string };

export interface ViewHandlers {
  cards: Cards;
  /** Store an address that the visitor entered in a form. */
  identify: (email: string) => Promise<string | undefined>;
  /** An article took the place of a conversation. */
  leaveConversation: () => void;
  /** The view that the visitor came from. */
  previous: () => Route | undefined;
  redraw: () => void;
  startTour: (id: string) => void;
}

export const createViews = (
  services: Services,
  loads: Loads,
  {
    cards,
    identify,
    leaveConversation,
    previous,
    redraw,
    startTour,
  }: ViewHandlers
) => {
  const { data, emit, labels, metrics, navigate, session } = services;

  const conversationRows = () =>
    orderedConversations(data).map((conversation) => {
      const last = partsOf(conversation).at(-1) ?? {};
      const node = row(
        authorName(fieldsOf(last.author)) || labels.conversation,
        blocksText(last.blocks),
        () =>
          navigate({
            id: idOf(conversation.id),
            origin: "Messages Page - Click Conversation",
            view: "conversation",
          })
      );
      node.classList.toggle("unread", conversation.read === false);
      return node;
    });
  const drawMessages = () => [
    ...conversationRows(),
    ...(data.features.inbound_messages === false
      ? []
      : [
          button(
            labels.newConversation,
            () => navigate({ view: "conversation" }),
            "primary"
          ),
        ]),
  ];

  const tasks = (checklists: readonly Fields[]): Drawing => ({
    nodes: drawTasks(services, checklists, {
      async complete(checklist, id) {
        const answer = await session.read(
          `/checklists/${idOf(checklist.id)}/complete_task`,
          {
            checklist_progress_id: checklist.checklist_progress_id,
            task_id: id,
          }
        );
        if (answer) {
          data.checklists = upsertRow(data.checklists, markTask(checklist, id));
          redraw();
          void loads.refreshChecklists();
        }
      },
      startTour,
    }),
    title: labels.tasks,
  });

  const visitNews = (times: number) => {
    for (let count = 0; count < times; count += 1) {
      void session.read("/news/visit", { newsfeed_id: data.ping.newsfeed_id });
    }
    data.ping = {
      ...data.ping,
      user: { ...fieldsOf(data.ping.user), unread_news_items_count: 0 },
    };
  };

  /** Load the home view with the news that one of its cards shows. */
  const loadHome = async (announce: boolean, inner = false) => {
    if (announce && !data.home) {
      metrics.add(["viewed", "loading"]);
    }
    await Promise.all([
      loads.home(),
      ...(hasSpace(data, "news") ? [loads.news()] : []),
    ]);
    if (announce || inner) {
      metrics.add(["viewed", "home"]);
      logHomeCards(services);
    }
  };

  const articles = new Map<string, Fields>();
  const article = async ({
    browse,
    found,
    id,
    linked = false,
    over,
    suggested = false,
  }: Extract<Route, { view: "article" }>) => {
    const source = sourceOf(previous(), suggested);
    if (!browse && over === undefined) {
      await loadHome(true);
    }
    const kept = browse ? undefined : (found ?? articles.get(id));
    const answer =
      kept ??
      (await session.read(
        `/articles/${id}`,
        { browse_mode: browse, conversation_id: null },
        {
          onFailure: (refused) =>
            reportFailure(
              emit,
              {
                target: { articleId: numeric(id) },
                what: "load article",
                ...(browse
                  ? { type: "article_load_failed" }
                  : { method: "showArticle", type: "content_load_failed" }),
              },
              codeOf(refused)
            ),
        }
      ));
    if (!answer) {
      return;
    }
    if (!browse) {
      articles.set(id, answer);
      metrics.add(
        ["viewed", "article", "in_app", "from_conversation"],
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        {
          owner: "educate",
          article_id: linked ? id : Number(id),
          conversation_id: null,
          article_channel: "messenger",
          article_source: "conversation",
        },
        "educate_event"
      );
    }
    if (over !== undefined && over !== "new") {
      leaveConversation();
    }
    metrics.add(["viewed", "help"]);
    return { nodes: drawArticle(services, answer, source), title: labels.help };
  };

  const newsItem = async (id: string, listed: boolean) => {
    if (!listed) {
      metrics.add(["viewed", "news"]);
    }
    const known = listed && data.news.find((item) => idOf(item.id) === id);
    const item = known || (await session.read(`/news/${id}`));
    if (!item) {
      return;
    }
    visitNews(!listed && data.news.length ? 1 : 2);
    metrics.add(["viewed", "news_item", "messenger", "messenger"], {
      news_item_id: item.id,
    });
    return { nodes: drawNewsItem(services, item, listed), title: labels.news };
  };

  const ticket = async ({
    direct = false,
    id,
    linked = false,
  }: Extract<Route, { view: "ticket" }>) => {
    let code = "";
    // Intercom's own page asks once more when the page opened the ticket.
    const [answer] = await Promise.all(
      (direct ? [1, 2] : [1]).map(() =>
        session.read(
          `/tickets/${id}`,
          {},
          {
            onFailure(refused) {
              code = codeOf(refused);
            },
          }
        )
      )
    );
    if (!answer) {
      if (direct) {
        reportFailure(
          emit,
          {
            method: "showTicket",
            target: { ticketId: numeric(id) },
            type: "content_load_failed",
            what: "load ticket",
          },
          code
        );
      }
      return;
    }
    const others = direct ? 3 : 2;
    for (let count = linked ? 1 : others; count > 0; count -= 1) {
      void session.read(`/tickets/${id}/read`);
    }
    metrics.add(
      [
        "viewed",
        "ticket_details",
        "messenger",
        linked ? "conversation" : "from_ticket_space",
      ],
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      {
        ticketTypeId: answer.ticket_type_id,
        status: fieldsOf(answer.current_status).type,
        conversationId: answer.conversation_id,
      }
    );
    return { nodes: drawTicket(services, answer), title: labels.tickets };
  };

  const ticketForm = async ({
    conversation,
    id,
  }: Extract<Route, { view: "ticket-form" }>): Promise<Drawing | undefined> => {
    if (conversation) {
      leaveConversation();
    }
    const [types, form] = await Promise.all([
      conversation ? undefined : quietly(session.send("/tickets/types")),
      session.read("/tickets/ticket_form", {
        attributes: "[]",
        ticket_type_id: id,
      }),
    ]);
    if (types) {
      data.ticketTypes = rowsOf(types.value);
    }
    if (!form) {
      return;
    }
    const attributes = rowsOf(form.form_fields);
    const known = Boolean(session.state.identity.email ?? data.user.email);
    return {
      form: {
        fields: [
          ...(known
            ? []
            : [
                {
                  label: labels.email,
                  name: emailField,
                  required: true,
                  type: "email" as const,
                },
              ]),
          ...ticketFields(attributes),
        ],
        async submit(values) {
          const created = await session.read("/tickets/create", {
            attributes: JSON.stringify(ticketValues(attributes, values)),
            type_id: id,
            ...(conversation && { conversation_id: conversation }),
          });
          if (!created) {
            throw new Error("Intercom did not store the ticket");
          }
          const email = known ? undefined : values[emailField];
          if (email) {
            void identify(email);
          }
          navigate({ id: idOf(created.id), view: "ticket" });
        },
      },
      title: textOf(form.name) ?? labels.createTicket,
    };
  };

  const checklist = async (id: string, trigger: number | undefined) => {
    const [answer] = await Promise.all([
      session.read(`/checklists/${id}/fetch`, {
        trigger_method: trigger ?? triggers.code,
      }),
      loads.checklists(),
      loads.refreshChecklists(),
    ]);
    const started = fieldsOf(answer?.checklist);
    if (!started.id) {
      return;
    }
    data.checklists = upsertRow(data.checklists, started);
    metrics.add(["viewed", "tasks"]);
    reportChecklist(services, started, true);
    return tasks([started]);
  };

  /** Load what a view needs, report the visit, and return its content. */
  const visit = async (
    route: SheetRoute,
    announce: boolean,
    /** The visitor comes from something in this list. */
    within: boolean
  ): Promise<Drawing | undefined> => {
    switch (route.view) {
      case "home": {
        await loadHome(announce, route.inner);
        return { nodes: drawHome(services, cards) };
      }
      case "messages": {
        await Promise.all([loads.conversationList(), loads.ticketsContent()]);
        if (!within) {
          metrics.add(["viewed", "messages"]);
        }
        metrics.add(["viewed", "conversation_list", "messenger", "messenger"]);
        return { nodes: drawMessages(), title: labels.messages };
      }
      case "help": {
        await loads.help();
        metrics.add(["viewed", "help"]);
        return { nodes: drawHelp(services), title: labels.help };
      }
      case "collection": {
        await loads.help();
        metrics.add(["viewed", "help"]);
        return {
          nodes: drawCollection(services, route.id),
          title: labels.help,
        };
      }
      case "article": {
        return await article(route);
      }
      case "news": {
        await loads.news();
        visitNews(1);
        if (!within) {
          metrics.add(["viewed", "news"]);
        }
        metrics.add(["viewed", "newsfeed", "messenger", "messenger"]);
        return { nodes: drawNews(services), title: labels.news };
      }
      case "news-item": {
        return await newsItem(route.id, route.listed);
      }
      case "tasks": {
        const known = data.checklists.length > 0;
        if (known) {
          void session.read("/checklists/resolve", {
            checklist_progress_ids: data.checklists.map(
              (item) => item.checklist_progress_id
            ),
          });
          await loads.refreshChecklists();
        } else {
          await loads.checklists();
        }
        metrics.add(["viewed", "tasks"]);
        for (const item of data.checklists) {
          reportChecklist(services, item, known);
        }
        return tasks(data.checklists);
      }
      case "checklist": {
        return await checklist(route.id, route.trigger);
      }
      case "tickets": {
        await loads.tickets();
        metrics.add(["viewed", "tickets"]);
        return { nodes: drawTickets(services), title: labels.tickets };
      }
      case "ticket": {
        return await ticket(route);
      }
      case "ticket-form": {
        return await ticketForm(route);
      }
      default: {
        return undefined;
      }
    }
  };

  return {
    /** Draw a view again from what is already loaded, if new data can change it. */
    again(route: SheetRoute): Drawing | undefined {
      switch (route.view) {
        case "home": {
          return data.home && { nodes: drawHome(services, cards) };
        }
        case "messages": {
          return { nodes: drawMessages(), title: labels.messages };
        }
        case "tasks": {
          return tasks(data.checklists);
        }
        case "checklist": {
          return tasks(
            data.checklists.filter((item) => idOf(item.id) === route.id)
          );
        }
        default: {
          return undefined;
        }
      }
    },
    empty: (): Drawing => ({ nodes: [element("p", {}, labels.formError)] }),
    visit,
  };
};
