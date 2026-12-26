import { isCallable } from "@ownside/core/callable";
import type { Value } from "@ownside/core/values";

import type { Context } from "./context.js";
import { at, textAt } from "./paths.js";

/** A chat or help center that a module of the resource center opens. */
export interface HelpProvider {
  /** What the account calls it. */
  name: "chat" | "helpcenter";
  /** Where its window opens. */
  position?: "bottom-left" | "bottom-right" | "top-left" | "top-right";
  provider: string;
  /** The page of a provider that lives in a frame. */
  url?: string;
}
const globals = new Map([
  ["drift-native-chat", "drift"],
  ["intercom-chat", "Intercom"],
  ["visitorAssist", "visitorAssist"],
  ["zendesk-chat", "zE"],
  ["zendesk-messaging", "zE"],
  ["zendesk-native-kb", "zE"],
]);
type CallValue = Value | (() => void) | ((count: Value) => void);
type Callables = Record<string, ((...values: CallValue[]) => void) | undefined>;
interface Reachable {
  [name: string]: Reachable | undefined;
}
export const isNativeProvider = (provider: string | undefined) =>
  provider !== undefined && globals.has(provider);

interface HelpProvidersOptions {
  context: Context;
  onClose: () => void;
  onUnread: (count: number) => void;
}
/** Work with the chat widgets of other vendors that the page already loaded. */
export const createHelpProviders = ({
  context: { identity, metadata, report, signal },
  onClose,
  onUnread,
}: HelpProvidersOptions) => {
  const prepared = new Set<string>();
  const failed = new Set<string>();
  // SAFETY: Only functions that exist are called, and what they return is not used.
  const host: Window = window;
  // SAFETY: What is read is checked before it is called.
  const page = host as Window & Reachable;
  const find = (path: string) => {
    const names = path.split(".");
    const name = names.pop() ?? "";
    let holder: Reachable | undefined = page;
    for (const part of names) {
      holder = holder?.[part];
    }
    return { holder, name };
  };
  const call = (provider: string, path: string, ...values: CallValue[]) => {
    const { holder, name } = find(path);
    if (failed.has(provider) || !holder || !isCallable(holder[name])) {
      return;
    }
    try {
      // SAFETY: `isCallable` proved that this is a function of the provider.
      (holder as Callables)[name]?.(...values);
    } catch (error) {
      failed.add(provider);
      report(
        `Pendo could not reach ${provider}`,
        error instanceof Error ? error : undefined
      );
    }
  };
  const isLoaded = (provider: string) => {
    const { holder, name } = find(globals.get(provider) ?? "");
    return isCallable(holder?.[name]);
  };
  const unlessOver = (task: () => void) => () => {
    if (!signal.aborted) {
      task();
    }
  };
  const unread = (count: Value) => {
    if (!signal.aborted) {
      onUnread(Number(count) || 0);
    }
  };
  /** Hide the launcher of the provider, because the resource center opens it. */
  const prepare = ({ position, provider }: HelpProvider) => {
    if (prepared.has(provider) || !isLoaded(provider)) {
      return;
    }
    prepared.add(provider);
    const [vertical, horizontal] = position?.split("-") ?? [];
    const close = unlessOver(onClose);
    switch (provider) {
      case "zendesk-chat":
      case "zendesk-native-kb": {
        call(provider, "zE", "webWidget", "hide");
        call(provider, "zE", "webWidget", "updateSettings", {
          webWidget: {
            navigation: { popoutButton: { enabled: false } },
            position: {
              horizontal: horizontal ?? "right",
              vertical: vertical ?? "bottom",
            },
          },
        });
        call(provider, "zE", "webWidget:on", "close", () => {
          call(provider, "zE", "webWidget", "hide");
          close();
        });
        call(provider, "zE", "webWidget:on", "chat:unreadMessages", unread);
        break;
      }
      case "zendesk-messaging": {
        call(provider, "zE", "messenger", "hide");
        call(provider, "zE", "messenger:on", "close", close);
        call(provider, "zE", "messenger:on", "unreadMessages", unread);
        break;
      }
      case "intercom-chat": {
        call(provider, "Intercom", "update", {
          alignment: horizontal ?? "right",
          hide_default_launcher: true,
        });
        call(provider, "Intercom", "onHide", close);
        break;
      }
      case "drift-native-chat": {
        call(
          provider,
          "drift.on",
          "ready",
          unlessOver(() => {
            call(provider, "drift.hide");
            call(
              provider,
              "drift.identify",
              identity.visitor(),
              at(metadata.current(), "visitor")
            );
            call(
              provider,
              "drift.on",
              "message",
              unlessOver(() => onUnread(1))
            );
          })
        );
        call(
          provider,
          "drift.on",
          "chatClose",
          unlessOver(() => {
            onUnread(0);
            call(provider, "drift.hide");
            onClose();
          })
        );
        break;
      }
      default: {
        call(provider, "visitorAssist.onClose", close);
      }
    }
  };
  const open = (provider: string) => {
    const email = textAt(metadata.current(), "visitor.email");
    switch (provider) {
      case "zendesk-messaging": {
        call(provider, "zE", "messenger", "show");
        call(provider, "zE", "messenger", "open");
        break;
      }
      case "zendesk-native-kb": {
        call(provider, "zE", "webWidget", "updateSettings", {
          webWidget: {
            chat: { suppress: true },
            helpCenter: { suppress: false },
          },
        });
        call(provider, "zE", "webWidget", "show");
        call(provider, "zE", "webWidget", "open");
        break;
      }
      case "zendesk-chat": {
        call(provider, "zE", "webWidget", "updateSettings", {
          webWidget: {
            chat: { suppress: false },
            helpCenter: { suppress: true },
          },
        });
        call(provider, "$zopim.livechat.window.show");
        if (email) {
          call(provider, "zE", "webWidget", "prefill", {
            email: { value: email },
          });
        }
        break;
      }
      case "intercom-chat": {
        call(provider, "Intercom", "show");
        if (email) {
          call(provider, "Intercom", "update", { email });
        }
        break;
      }
      case "drift-native-chat": {
        call(provider, "drift.api.openChat");
        if (email) {
          call(provider, "drift.config", { email });
        }
        break;
      }
      default: {
        call(provider, "visitorAssist.launch");
      }
    }
    onUnread(0);
    return !failed.has(provider);
  };
  return { isLoaded, open, prepare };
};
export type HelpProviders = ReturnType<typeof createHelpProviders>;
