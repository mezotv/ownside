import { fieldsOf, isFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { idOf, rememberListed, rowsOf } from "./data.js";
import type { Data } from "./data.js";
import { codeOf, reportFailure } from "./errors.js";
import type { Services } from "./services.js";
import type { SendOptions } from "./session.js";

const newsLoad = "news";

/** Tell whether the workspace shows a tab. */
export const hasSpace = ({ ping }: Data, type: string) =>
  rowsOf(fieldsOf(ping.open_config).spaces).some(
    (space) => space.type === type
  );

/** Requests that fill the messenger. Each one runs once until its data is stale. */
export const createLoads = (
  { data, emit, layout, salesforce, session, signal, sounds }: Services,
  opened: (answer: Fields) => void,
  /** A list has newer messages of a conversation than this page. */
  ahead: (id: string) => void
) => {
  const running = new Map<string, Promise<void>>();
  const prefetched = new Set<string>();
  let listed: Promise<boolean> | undefined;
  let hasList = false;
  let listing: Promise<boolean> | undefined;
  const once = (name: string, task: () => Promise<boolean>) => {
    const current = running.get(name);
    if (current) {
      return current;
    }
    const run = async () => {
      if (!(await task())) {
        // A failed request may be tried again the next time.
        running.delete(name);
      }
    };
    const work = run();
    running.set(name, work);
    return work;
  };
  const read = async (
    path: string,
    params: Fields,
    store: (answer: Fields) => void,
    settings: SendOptions = {}
  ) => {
    const answer = await session.read(path, params, settings);
    if (answer && !signal.aborted) {
      store(answer);
    }
    return answer !== undefined;
  };
  const list = (found: readonly Fields[]) => {
    for (const conversation of found) {
      if (rememberListed(data, conversation)) {
        ahead(idOf(conversation.id));
      }
    }
  };
  const conversations = (source: string, visitor = false) =>
    read(
      "/conversations",
      {
        page: 1,
        per_page: 10,
        self_serve_suggestions_match:
          data.open.self_serve_suggestions_match === true,
        source,
      },
      (answer) => {
        const found = rowsOf(answer.conversations);
        hasList = true;
        list(found);
        sounds.announce(found);
        void salesforce.review(found);
      },
      {
        onFailure(refused) {
          if (visitor && !signal.aborted) {
            reportFailure(
              emit,
              {
                type: "conversations_load_failed",
                what: "load the conversation list",
              },
              codeOf(refused)
            );
          }
        },
      }
    );
  /** Remember that the list is on its way. */
  const track = async (load: Promise<boolean>) => {
    listing = load;
    const done = await load;
    if (listing === load) {
      listing = undefined;
    }
    return done;
  };
  const ticketsContent = () =>
    read("/tickets_content", {}, (answer) => {
      data.portals = answer;
    });
  const checklists = () =>
    read("/checklists/list", {}, (answer) => {
      data.checklists = rowsOf(answer.checklists);
    });

  const loads = {
    checklists: () => once("checklists", checklists),
    /** Load the list for the visitor, unless it is there or on its way. */
    async conversationList() {
      if (!hasList) {
        await (listing ?? track(conversations("Messages route loader", true)));
      }
    },
    conversations: (source: string) => track(conversations(source)),
    /** Read again what depends on who the visitor is. */
    expire() {
      running.delete("home");
    },
    help: () =>
      once("help", () =>
        read("/help_center_content", {}, (answer) => {
          data.help = answer;
        })
      ),
    home: () =>
      once("home", () =>
        read("/home", {}, (answer) => {
          data.home = answer;
          list(
            rowsOf(answer.cards).flatMap((card) =>
              card.type === "recent_conversation"
                ? rowsOf(card.conversations)
                : []
            )
          );
        })
      ),
    /** Read what a new conversation shows, where it differs from the first answer. */
    async newConversation() {
      const answer = await session.read("/new_conversation_content");
      if (isFields(answer?.new_conversation) && !signal.aborted) {
        data.open = { ...data.open, ...answer };
        opened(answer);
      }
    },
    news: () =>
      once(newsLoad, () =>
        read(
          "/news",
          { newsfeed_id: data.ping.newsfeed_id, page: 1 },
          (answer) => {
            data.news = rowsOf(answer.news_items);
          }
        )
      ),
    /** Tell the service which view opened, and keep what it allows. */
    async open(view?: string) {
      const answer = await session.read(
        "/open",
        {
          ...(layout.inline && { full_page_layout: true }),
          ...(view && { initial_view: view }),
        },
        {
          ...(layout.name === "spotlight" && {
            attributes: { fin_only_messenger: true },
          }),
          onAnswer({ requestId }) {
            data.openRequestId = requestId;
          },
          onFailure(refused) {
            if (!signal.aborted) {
              reportFailure(
                emit,
                { type: "open_failed", what: "open" },
                codeOf(refused)
              );
            }
          },
        }
      );
      if (!answer || signal.aborted) {
        return false;
      }
      data.open = answer;
      opened(answer);
      return true;
    },
    /** Load everything that the layout may show. It gives the conversation list. */
    prefetch() {
      // oxlint-disable-next-line unicorn/consistent-function-scoping -- It remembers what these loads read.
      const first = (
        name: string,
        task: () => Promise<boolean> | Promise<void>
      ) => {
        if (!prefetched.has(name)) {
          prefetched.add(name);
          void task();
        }
      };
      if (!layout.conversationOnly) {
        void loads.home();
        first("help", loads.help);
        if (hasSpace(data, "news")) {
          first("news", loads.news);
        }
        if (hasSpace(data, "tasks")) {
          first("tasks", loads.checklists);
        }
      }
      if (hasSpace(data, "messages") && !listed) {
        listed = track(conversations("messengerPrefetchSpaceData"));
      }
      if (hasSpace(data, "tickets")) {
        first("tickets_content", ticketsContent);
        first("tickets", loads.tickets);
      }
      return listed;
    },
    refreshChecklists: checklists,
    reset() {
      running.clear();
      prefetched.clear();
      listed = undefined;
      hasList = false;
      data.home = undefined;
    },
    tickets: () =>
      once("tickets", () =>
        read("/tickets", {}, (answer) => {
          data.tickets = rowsOf(answer.tickets);
        })
      ),
    ticketsContent,
  };
  return loads;
};

export type Loads = ReturnType<typeof createLoads>;
