import { applyDisplay, isOwnPlace, readDisplay } from "./display.js";
import { find, isCurrentPage, waitFor } from "./dom.js";
import type { MessageBoard } from "./message-board.js";
import type { Session } from "./session.js";
import { isUnlimited } from "./stored-queue.js";
import type { StoredQueue } from "./stored-queue.js";
import type { InAppMessage } from "./types.js";

const anchorLimit = 10_000;

/** Whether the route that the page set, or its path, matches a rule. */
export const matchesRoute = (session: Session, rule: string) => {
  try {
    // eslint-disable-next-line require-unicode-regexp -- The account writes the rule, and the flag would reject rules that work today.
    const pattern = new RegExp(rule);
    return [session.route, location.pathname].some(
      (route) => route !== null && pattern.test(route)
    );
  } catch {
    return false;
  }
};

/** Decides which of the waiting messages show on this page. */
export class MessageRules {
  readonly #board: MessageBoard;
  readonly #queue: StoredQueue;
  readonly #session: Session;
  /** Pages where the element of a saved step never came, for each message. */
  readonly #missing = new Map<string, string>();
  readonly #waiting = new Set<string>();

  constructor(session: Session, board: MessageBoard, queue: StoredQueue) {
    this.#session = session;
    this.#board = board;
    this.#queue = queue;
  }

  /** Try the elements again that were missing on the last page. */
  changePage() {
    for (const [queueId, path] of this.#missing) {
      if (path !== location.pathname) {
        this.#missing.delete(queueId);
      }
    }
  }

  readonly showWaiting = async () => {
    const session = this.#session;
    if (session.config.embedOnly) {
      return;
    }
    const messages = await this.#queue.list();
    const ordered = messages.toSorted(
      (one, other) => (one.priority ?? 0) - (other.priority ?? 0)
    );
    for (const message of ordered) {
      if (session.signal.aborted) {
        return;
      }
      // oxlint-disable-next-line no-await-in-loop -- An earlier message can take the place of a later one.
      await this.#consider(message);
    }
  };

  async #consider(message: InAppMessage) {
    const session = this.#session;
    const { queueId = "" } = message;
    if (queueId && (await this.#queue.isSnoozed(queueId))) {
      return;
    }
    const wanted = readDisplay(message);
    if (wanted.routeRule) {
      const isKnown = session.route !== null || session.routeKnown;
      if (!isKnown || !matchesRoute(session, wanted.routeRule)) {
        return;
      }
    }
    if (wanted.position) {
      message.position = wanted.position;
    }
    if (wanted.tooltipPosition) {
      message.tooltipPosition = wanted.tooltipPosition;
    }
    const goesOn = wanted.persistent || isUnlimited(message);
    if (goesOn && !(await this.#restoreStep(message))) {
      return;
    }
    if (message.savedStepName && this.#awaitsAnchor(message)) {
      return;
    }
    if (!goesOn && (await this.#queue.isLoading(queueId))) {
      return;
    }
    if (!session.signal.aborted && this.#show(message)) {
      await this.#queue.markLoading(queueId);
    }
  }

  #show(message: InAppMessage) {
    const { elementId, isInline } = readDisplay(message);
    const isPlaceable =
      !this.#session.isPreview(message) ||
      isOwnPlace(elementId) ||
      find(elementId);
    return isInline && isPlaceable
      ? this.#board.showIn(message, elementId)
      : this.#board.show(message);
  }

  /** Go on with the step where the visitor was, unless it is on another page. */
  async #restoreStep(message: InAppMessage) {
    const saved = await this.#queue.readStep(message.queueId ?? "");
    if (!saved) {
      return true;
    }
    const { displaySettings, stepName } = saved;
    if (displaySettings?.pageUrl && !isCurrentPage(displaySettings.pageUrl)) {
      return false;
    }
    if (displaySettings) {
      applyDisplay(message, displaySettings);
    }
    message.savedStepName = stepName ?? null;
    return true;
  }

  /** The element of a saved step can come later than the message. */
  #awaitsAnchor(message: InAppMessage) {
    const display = readDisplay(message);
    const isTooltip = display.tooltipPosition ?? message.tooltipPosition;
    const anchor = isTooltip
      ? display.elementId || message.elementId
      : display.isInline && display.elementId;
    if (
      !anchor ||
      isOwnPlace(anchor) ||
      find(anchor) ||
      this.#session.isPreview(message)
    ) {
      return false;
    }
    const { queueId = "" } = message;
    const isKnownMissing = this.#missing.get(queueId) === location.pathname;
    if (!this.#waiting.has(queueId) && !isKnownMissing) {
      void this.#waitForAnchor(message, queueId, anchor);
    }
    return true;
  }

  async #waitForAnchor(message: InAppMessage, queueId: string, anchor: string) {
    const session = this.#session;
    const { pathname } = location;
    this.#waiting.add(queueId);
    const found = await waitFor(anchor, anchorLimit, session.signal);
    this.#waiting.delete(queueId);
    if (session.signal.aborted) {
      return;
    }
    if (found) {
      this.#missing.delete(queueId);
      await this.showWaiting();
    } else if (location.pathname === pathname) {
      this.#missing.set(queueId, pathname);
      session.reportError(message);
    }
  }
}
