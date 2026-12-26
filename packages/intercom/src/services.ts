import type { Fields, Value } from "@ownside/core/values";
import type { WidgetHost } from "@ownside/widget/host";

import type { Analytics } from "./analytics.js";
import type { SheetRequest } from "./cards.js";
import type { Data } from "./data.js";
import type { IntercomLabels } from "./labels.js";
import type { Layout } from "./layout.js";
import type { Metrics } from "./metrics.js";
import type { IntercomOptions } from "./options.js";
import type { Salesforce } from "./salesforce.js";
import type { Session } from "./session.js";
import type { Sounds } from "./sounds.js";

/** Where the messenger can go. */
export type Route =
  | {
      view: "home" | "messages" | "help" | "news" | "tasks" | "tickets";
      /** The visitor moved here inside the open messenger. */
      inner?: boolean;
    }
  | {
      view: "conversation";
      /** The help article that the visitor starts a conversation from. */
      article?: Fields;
      id?: string;
      /** The visitor came from another conversation. */
      linked?: boolean;
      origin?: string;
      /** The page starts the conversation without the topics on offer. */
      skipsTopics?: boolean;
      text?: string;
    }
  | {
      view: "article";
      id: string;
      browse: boolean;
      /** The conversation that was open when the page asked for the article. */
      over?: string;
      /** The article itself, when an answer already brought it. */
      found?: Fields;
      /** The visitor followed a link to it. */
      linked?: boolean;
      /** The home view suggested it. */
      suggested?: boolean;
    }
  | { view: "attachments"; id: string }
  | { view: "collection"; id: string }
  | { view: "sheet"; sheet: SheetRequest }
  | {
      view: "ticket-form";
      id: string;
      /** The conversation that offered the form. */
      conversation?: string;
    }
  | { view: "checklist"; id: string; trigger?: number }
  | { view: "news-item"; id: string; listed: boolean }
  | {
      view: "ticket";
      id: string;
      /** The page asked for it, instead of a list or a form. */
      direct?: boolean;
      /** The visitor followed a link in a conversation. */
      linked?: boolean;
    }
  | { view: "product"; conversation: string; item: Fields; part: string };

export type IntercomEvent =
  | "calendar"
  | "change"
  | "email"
  | "end"
  | "entry"
  | "error"
  | "hide"
  | "meeting"
  | "resize"
  | "show"
  | "side-panel"
  | "start"
  | "unread";

/** Shared parts of one running messenger. */
export interface Services {
  analytics: Analytics;
  data: Data;
  emit: (event: IntercomEvent, value?: Value) => void;
  labels: IntercomLabels;
  layout: Layout;
  metrics: Metrics;
  /** Open the messenger at a place. */
  navigate: (route: Route) => void;
  openLink: (url: string, sameTab?: boolean) => void;
  options: IntercomOptions;
  /** Layer for banners, tours and other content beside the messenger. */
  overlay: () => WidgetHost;
  /** Aborts when consent ends. `signal` also aborts when the page shuts down. */
  permission: AbortSignal;
  /** Tell the workspace over the realtime connection. */
  publish: (name: string, data: Fields) => void;
  /** Run a public command, as the page does. */
  run: (name: string, value?: string) => void;
  salesforce: Salesforce;
  session: Session;
  signal: AbortSignal;
  sounds: Sounds;
}
