import { every } from "@ownside/core/client";

import { displayType, isOwnPlace } from "./display.js";
import { addStyles, addToBody, create, find } from "./dom.js";
import type { MessageBoard } from "./message-board.js";
import type { MessageQueue } from "./message-queue.js";
import { matchesRoute } from "./message-rules.js";
import type { Session } from "./session.js";
import type { StoredQueue } from "./stored-queue.js";
import type { InAppMessage } from "./types.js";
import type { Visitor } from "./visitor.js";

const overlayId = "gist-debug-overlay";
const stylesId = "gist-debug-overlay-styles";
const styles = `
#gist-debug-overlay {
  background: #12353a;
  border-radius: 8px;
  bottom: 16px;
  box-shadow: 0 4px 14px rgb(0 0 0 / 30%);
  color: #fff;
  font: 11px/1.5 system-ui, sans-serif;
  max-height: calc(100vh - 32px);
  overflow-y: auto;
  padding: 10px 12px;
  position: fixed;
  right: 16px;
  width: 280px;
  z-index: 99999999999;
}
#gist-debug-overlay header { display: flex; justify-content: space-between; }
#gist-debug-overlay h2 { font-size: 12px; margin: 8px 0 2px; }
#gist-debug-overlay p { margin: 0; overflow-wrap: anywhere; }
#gist-debug-overlay button {
  background: none;
  border: 0;
  color: inherit;
  cursor: pointer;
  font-size: 14px;
}
.gist-debug-msg { border-top: 1px solid #ffffff30; margin-top: 4px; }
.gist-debug-val-error { color: #ff8080; }
`;

const line = (text: string, isWrong = false) =>
  create("p", {
    className: isWrong ? "gist-debug-val-error" : "",
    textContent: text,
  });

export interface DebugParts {
  board: MessageBoard;
  queue: MessageQueue;
  stored: StoredQueue;
  visitor: Visitor;
}

/** Show in a corner of the page why messages do or do not appear. */
export const showDebugOverlay = (session: Session, parts: DebugParts) => {
  const { signal: ended } = session;
  const closed = new AbortController();
  const signal = AbortSignal.any([ended, closed.signal]);
  const close = create("button", {
    ariaLabel: "Close the debugger",
    textContent: "×",
    type: "button",
  });
  close.addEventListener("click", () => closed.abort());
  const details = create("div");
  const overlay = create(
    "div",
    { id: overlayId },
    create("header", {}, create("strong", {}, "In-app messages"), close),
    details
  );

  const describe = (message: InAppMessage, state: string) => {
    const gist = message.properties?.gist;
    const target = gist?.elementId ?? message.elementId;
    const rule = gist?.routeRuleWeb;
    const box = create(
      "div",
      { className: "gist-debug-msg" },
      line(`${displayType(message)}, ${state}: ${message.messageId}`)
    );
    if (rule) {
      const matches = matchesRoute(session, rule);
      box.append(
        line(
          `Route rule ${rule} ${matches ? "matches" : "does not match this route"}`,
          !matches
        )
      );
    }
    if (target && !isOwnPlace(target)) {
      const isMissing = !find(target);
      box.append(
        line(`Element ${target}${isMissing ? " is missing" : ""}`, isMissing)
      );
    }
    const { instanceId } = message;
    if (instanceId) {
      const dismiss = create("button", {
        textContent: "Close",
        type: "button",
      });
      dismiss.addEventListener("click", () => parts.board.close(instanceId));
      box.append(dismiss);
    }
    return box;
  };
  const draw = async () => {
    const { messages, route } = session;
    const { queue, stored, visitor } = parts;
    const queued = await stored.list();
    const waiting = queued.filter(({ queueId }) => !session.isShowing(queueId));
    if (signal.aborted) {
      return;
    }
    const user = visitor.isAnonymous ? "anonymous" : visitor.user;
    details.replaceChildren(
      create("h2", {}, "Configuration"),
      line(`Site ID: ${session.config.siteId}`),
      line(
        queue.usesStream ? "Live stream" : `Polls every ${queue.interval} s`
      ),
      create("h2", {}, "Visitor"),
      line(user ?? "none", !user),
      create("h2", {}, "Route"),
      line(route ?? "none", !route),
      create("h2", {}, `Messages (${messages.length + waiting.length})`),
      ...messages.map((message) => describe(message, "showing")),
      ...waiting.map((message) => describe(message, "waiting"))
    );
  };
  const names = [
    "messageShown",
    "messageDismissed",
    "messageInboxUpdated",
    "routeChanged",
  ] as const;
  const stops = names.map((name) => session.events.on(name, () => draw()));
  every(signal, 5000, () => draw());
  signal.addEventListener(
    "abort",
    () => {
      for (const stop of stops) {
        stop();
      }
      overlay.remove();
      find(stylesId)?.remove();
    },
    { once: true }
  );
  addStyles(stylesId, styles);
  addToBody(overlay, signal);
  void draw();
};
