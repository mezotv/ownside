import { isCallable } from "@ownside/core/callable";
import { isText } from "@ownside/core/values";

import { Kind } from "./codes.js";
import type { Entry } from "./codes.js";
import { isFailure } from "./context.js";
import type { Context, Failure } from "./context.js";

/** What Clarity's reports call the actions in a chat widget. */
const Chat = {
  AgentHidden: 2,
  AgentMessage: 5,
  Maximized: 3,
  Minimized: 4,
  Offline: 1,
  Online: 0,
  VisitorMessage: 6,
} as const;
/** What they call the use of the tools that a page offers to a browser agent. */
const Tool = { Activated: 1, Cancelled: 2, Capped: 3 } as const;
const toolNames = [
  "add_to_cart",
  "browse_store",
  "cancel_cart",
  "get_cart",
  "get_product",
  "get_ucp_profile",
  "manage_orders",
  "proceed_to_checkout",
  "search_catalog",
  "search_shop_policies_and_faqs",
  "show_variant",
  "update_cart_lines",
];
const longestToolName = 128;
const mostToolEvents = 100;

interface LiveChatEvents {
  availability_changed: { availability?: string };
  new_event: { author?: { type?: string } };
  visibility_changed: { visibility?: string };
}
type LiveChatMethod = <Name extends keyof LiveChatEvents>(
  name: Name,
  receive: (event: LiveChatEvents[Name]) => void
) => void;
type TidioEvent =
  | "close"
  | "messageFromOperator"
  | "messageFromVisitor"
  | "open";
type CrispCommand = [method: "off" | "on", event: string, run: () => void];
interface Host extends Window {
  $crisp?: { push: (command: CrispCommand) => void };
  LiveChatWidget?: { off: LiveChatMethod; on: LiveChatMethod };
  tidioChatApi?: { on: (event: TidioEvent, run: () => void) => void };
}
interface ToolDocument extends Document {
  modelContext?: Partial<EventTarget>;
}
interface ToolEvent extends Event {
  toolName?: string;
}

interface Parts {
  /** Add an event with the current time. */
  add: (kind: number, ...fields: (number | string)[]) => void;
  context: Context;
}
/** Start a module and return what ends it. */
type Module = (parts: Parts) => () => void;

const idle = () => {
  // The page has nothing to observe.
};

const liveChat: Module = ({ add }) => {
  const host: Host = window;
  const { LiveChatWidget: widget } = host;
  if (!widget) {
    return idle;
  }
  const shown = new Map([
    ["hidden", Chat.AgentHidden],
    ["maximized", Chat.Maximized],
    ["minimized", Chat.Minimized],
  ]);
  const onVisibility = ({
    visibility = "",
  }: LiveChatEvents["visibility_changed"]) => {
    const action = shown.get(visibility);
    if (action !== undefined) {
      add(Kind.Chat, action);
    }
  };
  const onMessage = ({ author }: LiveChatEvents["new_event"]) => {
    if (author) {
      add(
        Kind.Chat,
        author.type === "agent" ? Chat.AgentMessage : Chat.VisitorMessage
      );
    }
  };
  const onAvailability = ({
    availability,
  }: LiveChatEvents["availability_changed"]) =>
    add(Kind.Chat, availability === "online" ? Chat.Online : Chat.Offline);
  widget.on("visibility_changed", onVisibility);
  widget.on("new_event", onMessage);
  widget.on("availability_changed", onAvailability);
  return () => {
    widget.off("visibility_changed", onVisibility);
    widget.off("new_event", onMessage);
    widget.off("availability_changed", onAvailability);
  };
};

/** Tidio cannot remove a listener. The run ignores events that come after its end. */
const tidio: Module = ({ add }) => {
  const host: Host = window;
  const { tidioChatApi: widget } = host;
  widget?.on("open", () => add(Kind.Chat, Chat.Maximized));
  widget?.on("close", () => add(Kind.Chat, Chat.Minimized));
  widget?.on("messageFromVisitor", () => add(Kind.Chat, Chat.VisitorMessage));
  widget?.on("messageFromOperator", () => add(Kind.Chat, Chat.AgentMessage));
  return idle;
};

const crisp: Module = ({ add }) => {
  const host: Host = window;
  if (!host.$crisp) {
    return idle;
  }
  const handlers = [
    ["chat:opened", () => add(Kind.Chat, Chat.Maximized)],
    ["chat:closed", () => add(Kind.Chat, Chat.Minimized)],
    ["message:sent", () => add(Kind.Chat, Chat.VisitorMessage)],
    ["message:received", () => add(Kind.Chat, Chat.AgentMessage)],
  ] as const;
  for (const [event, run] of handlers) {
    host.$crisp.push(["on", event, run]);
  }
  return () => {
    for (const [event, run] of handlers) {
      host.$crisp?.push(["off", event, run]);
    }
  };
};

/** Report which of the page's tools a browser agent uses. */
const webTools: Module = ({ add, context }) => {
  const page: ToolDocument = document;
  const { modelContext } = page;
  if (!modelContext || !isCallable(modelContext.addEventListener)) {
    return idle;
  }
  const controller = new AbortController();
  let reported = 0;
  const report = ({ toolName, type }: ToolEvent) => {
    if (!isText(toolName) || !toolName || toolName.length > longestToolName) {
      return;
    }
    const action = type === "toolactivated" ? Tool.Activated : Tool.Cancelled;
    add(Kind.WebTool, action, toolNames.indexOf(toolName) + 1 || toolName);
    reported += 1;
    if (reported === mostToolEvents) {
      controller.abort();
      add(Kind.WebTool, Tool.Capped);
    }
  };
  for (const type of ["toolactivated", "toolcancel"]) {
    // Older browsers dispatch these events on the window.
    const target = `on${type}` in modelContext ? modelContext : window;
    target.addEventListener?.(
      type,
      (event) => context.measure(() => report(event)),
      { signal: controller.signal }
    );
  }
  return () => controller.abort();
};

const known = new Map<string, Module>([
  ["clarity.crisp.js", crisp],
  ["clarity.livechat.js", liveChat],
  ["clarity.tidio.js", tidio],
  ["clarity.webmcp.js", webTools],
]);

/**
 * Run the add-ons that Clarity's server or the project settings name. Their
 * addresses only select an implementation from this file. Nothing is loaded.
 */
export const createModules = (
  context: Context,
  onError: (error: Failure) => void
) => {
  const { baseline, clock, emit, signal } = context;
  const running = new Set<number>();
  let stops: (() => void)[] = [];
  const add: Parts["add"] = (kind, ...fields) => {
    const entry: Entry = [clock(), kind, ...fields];
    emit(entry);
  };
  /** Call back when recording ends, before the last upload. */
  const register = (stop: () => void) => {
    if (!signal.aborted) {
      stops.push(stop);
    }
  };
  return {
    /** Start `<address> <id>` unless a module with this ID runs. */
    load(reference: string) {
      const [address = "", number = ""] = reference.split(" ");
      const id = Math.trunc(Number(number));
      if (signal.aborted || running.has(id)) {
        return;
      }
      const [path = ""] = address.split(/[?#]/u);
      const start = known.get(path.slice(path.lastIndexOf("/") + 1));
      if (!start) {
        onError({ message: `MODULE: ${address}`, name: "Error" });
        return;
      }
      register(start({ add, context }));
      if (id) {
        running.add(id);
        baseline.modules([...running]);
      }
    },
    register,
    stop() {
      const ended = stops.toReversed();
      stops = [];
      for (const stop of ended) {
        try {
          stop();
        } catch (error) {
          // A page's callback must not keep the others from running.
          if (!isFailure(error)) {
            throw error;
          }
        }
      }
    },
  };
};
