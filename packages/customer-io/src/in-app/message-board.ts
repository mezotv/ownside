import { randomId } from "@ownside/core/crypto";

import {
  applyDisplay,
  displayType,
  needsReload,
  readDisplay,
} from "./display.js";
import { find } from "./dom.js";
import type { EmbedState } from "./embed-state.js";
import { hasHeight } from "./frames.js";
import type { Frames } from "./frames.js";
import type { MessageApi } from "./message-api.js";
import type { QueueGate } from "./queue-gate.js";
import type { Session } from "./session.js";
import type { StoredQueue } from "./stored-queue.js";
import type {
  DismissReason,
  DisplaySettings,
  InAppMessage,
  ShownMessage,
} from "./types.js";

/** Shows and closes messages, and reports views to Customer.io. */
export class MessageBoard {
  readonly #api: MessageApi;
  readonly #closing = new Set<string>();
  readonly #embeds: EmbedState;
  readonly #frames: Frames;
  readonly #gate: QueueGate;
  readonly #queue: StoredQueue;
  readonly #session: Session;

  constructor(
    session: Session,
    parts: {
      api: MessageApi;
      embeds: EmbedState;
      frames: Frames;
      gate: QueueGate;
      queue: StoredQueue;
    }
  ) {
    this.#session = session;
    this.#api = parts.api;
    this.#embeds = parts.embeds;
    this.#frames = parts.frames;
    this.#gate = parts.gate;
    this.#queue = parts.queue;
  }

  #start(message: InAppMessage, changes: Partial<InAppMessage>) {
    const shown = Object.assign(message, changes, {
      firstLoad: true,
      instanceId: randomId(),
      renderStartTime: Date.now(),
    });
    this.#session.add(shown);
    this.#frames.mount(shown, shown.savedStepName || null);
    return shown;
  }

  /** Show a message over the page or as a tooltip. */
  show(message: InAppMessage) {
    const session = this.#session;
    if (!session.visible || session.isShowing(message.queueId)) {
      session.log(`Not showing message ${message.messageId} now.`);
      return;
    }
    const display = readDisplay(message);
    if (!message.tooltipPosition && display.tooltipPosition) {
      message.tooltipPosition = display.tooltipPosition;
    }
    if (message.tooltipPosition) {
      return this.#showTooltip(message, display.elementId || message.elementId);
    }
    if (session.overlayInstance) {
      session.log(`Message ${session.overlayInstance} covers the page.`);
      return;
    }
    const shown = this.#start(message, {
      overlay: true,
      shouldResizeHeight: true,
      shouldScale: display.scale,
    });
    session.overlayInstance = shown.instanceId;
    return shown;
  }

  #showTooltip(message: InAppMessage, target: string | null | undefined) {
    const session = this.#session;
    if (!find(target) && !session.isPreview(message)) {
      session.log(`No element "${target ?? ""}" for this tooltip.`);
      session.reportError(message);
      return;
    }
    const present = session.messages.find(
      (entry) => entry.tooltipPosition && entry.elementId === target
    );
    if (present) {
      session.reportDismissed(present, "displaced");
      this.#frames.tooltips.remove(present);
      session.remove(present);
    }
    return this.#start(message, {
      elementId: target ?? null,
      overlay: false,
      shouldResizeHeight: false,
      shouldScale: false,
    });
  }

  /** Show a message inside an element of the page. */
  showIn(message: InAppMessage, elementId: string) {
    const session = this.#session;
    const isTaken = session.messages.some(
      (entry) => entry.elementId === elementId
    );
    if (
      isTaken ||
      (!session.visible && !message.embedId) ||
      session.isShowing(message.queueId)
    ) {
      session.log(`Not showing message ${message.messageId} now.`);
      return;
    }
    return this.#start(message, {
      elementId,
      overlay: false,
      shouldResizeHeight: !hasHeight(elementId),
      shouldScale: false,
    });
  }

  /** Take a message away without telling anyone. */
  async remove(message: ShownMessage, fades = true) {
    const session = this.#session;
    if (message.embedId) {
      this.#embeds.rendered.delete(message.embedId);
    }
    await this.#frames.unmount(message, fades);
    session.remove(message);
    if (session.overlayInstance === message.instanceId) {
      session.overlayInstance = null;
    }
    session.preview?.ended();
  }

  async dismiss(message: ShownMessage, reason: DismissReason = "dismissed") {
    this.#session.reportDismissed(message, reason);
    const { embedId } = message;
    if (reason === "dismissed" && embedId) {
      this.#embeds.close(embedId);
      if (readDisplay(message).embedFrequency === "untilDismissed") {
        this.#embeds.hide(embedId);
      }
    }
    await this.remove(message);
  }

  /** Close a message for good, then show the next one. */
  async close(instanceId: string) {
    const message = this.#session.find(instanceId);
    if (!message || this.#closing.has(instanceId)) {
      return;
    }
    this.#closing.add(instanceId);
    try {
      await this.finish(message);
      await this.dismiss(message);
      await this.#session.showWaiting();
    } finally {
      this.#closing.delete(instanceId);
    }
  }

  /** Remember that the visitor is done with a message. */
  async finish(message: InAppMessage) {
    if (readDisplay(message).persistent) {
      // The original counts this view twice, which matters for broadcasts.
      await this.#queue.markSeen(message);
      await this.logView(message);
      await this.#queue.forgetStep(message.queueId ?? "");
    }
    await this.#queue.markDismissed(message);
  }

  async logView(message: InAppMessage) {
    const { messageId, queueId } = message;
    if (queueId) {
      await this.#queue.markSeen(message);
      await this.logQueueView(queueId);
      return;
    }
    await this.#api.send(`/api/v1/logs/message/${messageId}`, {
      body: {},
      method: "POST",
    });
  }

  logQueueView(queueId: string) {
    return this.#gate.watch(() =>
      this.#api.send(`/api/v1/logs/queue/${queueId}`, {
        body: {},
        method: "POST",
      })
    );
  }

  /** Load a message again, in the place that its settings name now. */
  async reload(message: ShownMessage, step: string | null) {
    const session = this.#session;
    const display = readDisplay(message);
    const isTooltip = displayType(message) === "tooltip";
    if (session.signal.aborted) {
      return;
    }
    message.isDisplayChange = true;
    message.renderStartTime = Date.now();
    if (session.overlayInstance === message.instanceId) {
      session.overlayInstance = null;
    }
    const occupant = isTooltip
      ? undefined
      : session.messages.find(
          (entry) =>
            message.elementId &&
            entry.elementId === message.elementId &&
            entry.instanceId !== message.instanceId
        );
    if (occupant) {
      await this.dismiss(occupant, "displaced");
      if (session.signal.aborted) {
        return;
      }
    }
    message.shouldScale = Boolean(message.overlay) && display.scale;
    message.shouldResizeHeight =
      !isTooltip &&
      (Boolean(message.overlay) || !hasHeight(message.elementId ?? ""));
    if (message.overlay) {
      session.overlayInstance = message.instanceId;
    }
    this.#frames.mount(message, step);
  }

  /** Move a message to follow new settings, and load it again. */
  async move(
    message: ShownMessage,
    step: string | null,
    wanted: DisplaySettings
  ) {
    if (needsReload(message, wanted)) {
      await this.#frames.unmount(message);
      applyDisplay(message, wanted);
    }
    await this.reload(message, step);
  }

  /** Take the frame away and keep the message, such as to pick an element. */
  async lift(message: ShownMessage) {
    await this.#frames.unmount(message);
  }

  /** Remove messages whose elements left the page with the last route. */
  async removeLost() {
    for (const message of this.#session.messages) {
      if (!find(`gist-${message.instanceId}`)) {
        // oxlint-disable-next-line no-await-in-loop -- Each removal can show the next message.
        await this.remove(message);
      }
    }
  }

  clear() {
    const { messages } = this.#session;
    for (const message of messages) {
      void this.#frames.unmount(message, false);
    }
    this.#session.messages = [];
  }
}
