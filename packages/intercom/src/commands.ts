import { isCallable } from "@ownside/core/callable";
import { readCookie } from "@ownside/core/cookies";
import { fieldsOf, isFields, isPresent, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { build } from "./build.js";
import { cookieNames } from "./cookies.js";
import { idOf } from "./data.js";
import type { Events, IntercomHandler } from "./events.js";
import type { Runtime } from "./runtime.js";
import type { IntercomEvent, Route } from "./services.js";

export type IntercomArgument = IntercomHandler | Value;
export type IntercomCommand = [name: string, ...args: IntercomArgument[]];
export type IntercomResult = (() => void) | Promise<string | undefined> | Value;

/** What the commands need from the client that owns the visitor session. */
export interface CommandHost {
  appId: () => string;
  boot: (settings: Fields) => void;
  events: Events;
  /** Settings that the page gave. */
  settings: () => Fields;
  runtime: () => Runtime | undefined;
  shutdown: (clear: boolean) => void;
  update: (settings: Fields) => void;
  /** Run after the first ping answered. */
  whenReady: (task: (runtime: Runtime) => void) => void;
}

export const dataOf = (value: IntercomArgument): Value =>
  isCallable(value) ? undefined : value;
const handlerOf = (value: IntercomArgument) =>
  isCallable(value) ? value : undefined;
const wholeNumber = /^\d+/u;
const numberIn = (value: IntercomArgument) =>
  wholeNumber.exec(idOf(dataOf(value)))?.[0];

const spaces = new Map<string, Extract<Route, { inner?: boolean }>["view"]>([
  ["help", "help"],
  ["home", "home"],
  ["messages", "messages"],
  ["news", "news"],
  ["tasks", "tasks"],
  ["tickets", "tickets"],
]);

type Action = (...args: IntercomArgument[]) => void;
type Getter = (...args: IntercomArgument[]) => IntercomResult;

/** Commands of the public `Intercom()` function. */
export const createCommands = (host: CommandHost) => {
  const { events, whenReady } = host;
  const go = (route: Route) => {
    whenReady(({ messenger }) => messenger.go(route, { visitor: false }));
  };
  const listen =
    (event: IntercomEvent, first?: () => Value): Action =>
    (value) => {
      const handler = handlerOf(value);
      if (handler) {
        events.add(event, handler);
        const known = first?.();
        // A panel that is closed has nothing to tell.
        if (first && (known !== undefined || event !== "side-panel")) {
          handler(known);
        }
      }
    };
  const openById =
    (create: (id: string) => Route): Action =>
    (value) => {
      const id = idOf(dataOf(value));
      if (id) {
        go(create(id));
      }
    };

  const actions = new Map<string, Action>([
    ["boot", (settings) => host.boot(fieldsOf(dataOf(settings)))],
    ["update", (settings) => host.update(fieldsOf(dataOf(settings)))],
    ["shutdown", (clear) => host.shutdown(dataOf(clear) !== false)],
    [
      "show",
      () => {
        whenReady(({ layout, messenger, metrics }) => {
          if (layout.inline) {
            return;
          }
          metrics.add(["opened", "messenger", "in_app", "from_api"]);
          messenger.open(false, true);
        });
      },
    ],
    ["hide", () => whenReady(({ messenger }) => messenger.hide())],
    [
      "showSpace",
      (value) => {
        const view = spaces.get(idOf(dataOf(value)));
        if (view) {
          go({ view });
        }
      },
    ],
    ["showMessages", () => go({ view: "messages" })],
    [
      "showNewMessage",
      (value) => {
        const text = textOf(dataOf(value));
        go({ view: "conversation", ...(text && { text }) });
      },
    ],
    [
      "startConversation",
      (value, extra) => {
        const text = textOf(dataOf(value));
        const append = fieldsOf(dataOf(extra)).appendToLastConversation;
        if (text) {
          whenReady((runtime) => {
            void runtime.startConversation(text, append === true);
          });
        }
      },
    ],
    ["showConversation", openById((id) => ({ id, view: "conversation" }))],
    ["showArticle", openById((id) => ({ browse: false, id, view: "article" }))],
    [
      "showCollection",
      (value) => {
        const id = idOf(dataOf(value));
        // This command moves inside the messenger, but does not open it.
        whenReady(({ messenger }) =>
          messenger.go(
            { id, view: "collection" },
            { quiet: true, visitor: false }
          )
        );
      },
    ],
    ["showNews", openById((id) => ({ id, listed: false, view: "news-item" }))],
    ["showTicket", openById((id) => ({ direct: true, id, view: "ticket" }))],
    ["showTicketForm", openById((id) => ({ id, view: "ticket-form" }))],
    [
      "startSurvey",
      (value) => {
        const id = numberIn(value);
        if (id) {
          whenReady(({ metrics, surveys }) => {
            void surveys.start(id);
            metrics.add(["requested", "messenger", "survey", "from_api"], {
              ruleset_id: Number(id),
            });
          });
        }
      },
    ],
    [
      "startTour",
      (value) => {
        const id = numberIn(value);
        if (id) {
          whenReady(({ metrics, tours }) => {
            void tours.start(id);
            metrics.add(["requested", "messenger", "tour", "from_api"], {
              tour_id: Number(id),
            });
          });
        }
      },
    ],
    [
      "startChecklist",
      (value) => {
        const id = numberIn(value);
        if (id) {
          go({ id, view: "checklist" });
        }
      },
    ],
    [
      "hideNotifications",
      (value) => {
        const hidden = dataOf(value) === true;
        whenReady(({ notifications }) => notifications.setHidden(hidden));
      },
    ],
    [
      "trackEvent",
      (name, metadata) => {
        const event = textOf(dataOf(name));
        const fields = dataOf(metadata);
        if (event) {
          whenReady((runtime) => {
            void runtime.trackEvent(
              event,
              isFields(fields) ? fields : undefined
            );
          });
        }
      },
    ],
    [
      "setAuthTokens",
      (value) => {
        const tokens = dataOf(value);
        if (isFields(tokens)) {
          whenReady(({ session }) => {
            void session.read("/user_auth_tokens", {
              auth_tokens: JSON.stringify(tokens),
            });
          });
        }
      },
    ],
    [
      "ready",
      (value) => {
        const handler = handlerOf(value);
        whenReady(() => handler?.());
      },
    ],
    [
      "getOngoingConversation",
      (value) => {
        const handler = handlerOf(value);
        whenReady((runtime) => {
          const answer = async () => handler?.(await runtime.ongoing());
          void answer();
        });
      },
    ],
    [
      "onEntryChange",
      listen(
        "entry",
        // oxlint-disable-next-line sort-keys -- The page receives the fields in this order.
        () => host.runtime()?.entry.state ?? { state: "hidden", height: 0 }
      ),
    ],
    [
      "onSidePanelChangeEnd",
      listen("side-panel", () => host.runtime()?.messenger.sidePanel.state),
    ],
    ["onEmbeddedComposerResize", listen("resize")],
    [
      "collapseEmbeddedComposer",
      () =>
        whenReady(({ messenger }) => messenger.embedded.collapse("host_api")),
    ],
    ["onShow", listen("show")],
    ["onHide", listen("hide")],
    [
      "onUnreadCountChange",
      listen("unread", () => host.runtime()?.unread ?? 0),
    ],
    ["onUserEmailSupplied", listen("email")],
    [
      "onConversationChange",
      listen("change", () => {
        const id = host.runtime()?.messenger.thread.current;
        return id === "new" ? null : (id ?? null);
      }),
    ],
    ["onCalendarDisplayed", listen("calendar")],
    ["onMeetingBooked", listen("meeting")],
    ["onConversationStart", listen("start")],
    ["onConversationEnd", listen("end")],
    [
      "offError",
      (value) => {
        const handler = handlerOf(value);
        if (handler) {
          events.remove("error", handler);
        }
      },
    ],
    [
      "startFullPageMessenger",
      (selector) => {
        const container = textOf(dataOf(selector));
        if (container) {
          whenReady((runtime) => runtime.embed(container));
        }
      },
    ],
    ["stopFullPageMessenger", () => whenReady((runtime) => runtime.embed())],
  ]);
  const getters = new Map<string, Getter>([
    [
      "onError",
      (value) => {
        const handler = handlerOf(value);
        if (!handler) {
          return;
        }
        events.add("error", handler);
        return host.runtime()?.data.features.messenger_error_callbacks === true
          ? () => events.remove("error", handler)
          : undefined;
      },
    ],
    [
      "trigger",
      (id, extra) => {
        const runtime = host.runtime();
        return runtime?.ready
          ? runtime.triggers.fire(idOf(dataOf(id)), fieldsOf(dataOf(extra)))
          : undefined;
      },
    ],
    [
      "triggerBot",
      (id, extra, reattach) => {
        const runtime = host.runtime();
        return runtime?.ready
          ? runtime.triggerBot(
              idOf(dataOf(id)),
              fieldsOf(dataOf(extra)),
              dataOf(reattach) === true
            )
          : undefined;
      },
    ],
    [
      "getVisitorId",
      () =>
        host.runtime()?.session.state.anonymousId ??
        readCookie(cookieNames(host.appId()).visitor),
    ],
    ["getSettings", () => host.settings()],
    ["getSmartSuggestions", () => host.runtime()?.smartSuggestions()],
    [
      "whoami",
      () => {
        const runtime = host.runtime();
        return isPresent(runtime?.data.user.id) ? runtime.whoami() : undefined;
      },
    ],
    ["version", () => build],
  ]);

  /** Run one command. An unknown name does nothing, as in Intercom's script. */
  return (name: string, ...args: IntercomArgument[]): IntercomResult => {
    if (host.settings().disabled === true && name !== "boot") {
      return;
    }
    actions.get(name)?.(...args);
    return getters.get(name)?.(...args);
  };
};

export type IntercomApi = ((
  name: string,
  ...args: IntercomArgument[]
) => IntercomResult) & {
  booted?: boolean;
};
