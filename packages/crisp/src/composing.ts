import type { Fields } from "@ownside/core/values";

import { childField } from "./wire.js";
import type { Wire } from "./wire.js";

const ending = /^\S+[?!.():;\u4E00-\u9FFF\u0E00-\u0E7F]/u;

/** The text without the word that the visitor is still typing. */
export const completedWords = (text: string) => {
  if (/^\s/u.test(text)) {
    return "";
  }
  const [last = ""] = text.split(/\s/u).slice(-1);
  const start = text.length - last.length;
  return (text.slice(0, start) + (ending.exec(last)?.[0] ?? "")).trim();
};

interface Settings {
  excerpts: () => boolean;
  onSent: (data: Fields) => void;
}

/** Tell operators when the visitor types, without half-typed words. */
export const createComposing = (wire: Wire, settings: Settings) => {
  let last: Fields = { type: "stop" };
  let lastSession: string | undefined = wire.session.id;
  let since = 0;
  let cancel: (() => void) | undefined;
  return (session: string, type: "start" | "stop", text = "") => {
    const excerpt = settings.excerpts()
      ? completedWords(text) || undefined
      : undefined;
    const changed = type !== last.type || session !== lastSession;
    const stale = last.type === "start" && Date.now() - since >= 60_000;
    if (!changed && !stale && excerpt === last.excerpt) {
      return;
    }
    since = Date.now();
    lastSession = session;
    last = {
      ...childField(wire, session),
      type,
      ...(excerpt && { excerpt }),
    };
    if (changed) {
      cancel?.();
      cancel = undefined;
    }
    cancel ??= wire.scope.timeout(
      () => {
        cancel = undefined;
        wire.socket.emit("message:compose:send", last);
        settings.onSent(last);
      },
      changed ? 0 : 6000
    );
  };
};
