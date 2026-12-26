import { fieldsOf, isFlag } from "@ownside/analytics-js/values";
import type { Fields } from "@ownside/analytics-js/values";
import { later } from "@ownside/core/client";

import { displayType, findFrame, needsReload, readDisplay } from "./display.js";
import { isCurrentPage, isWebAddress } from "./dom.js";
import type { EmbedState } from "./embed-state.js";
import type { Frames } from "./frames.js";
import type { MessageApi } from "./message-api.js";
import type { MessageBoard } from "./message-board.js";
import { minute } from "./message-storage.js";
import type { Session } from "./session.js";
import { isUnlimited } from "./stored-queue.js";
import type { StoredQueue } from "./stored-queue.js";
import type {
  DisplaySettings,
  MessageProperties,
  ShownMessage,
  StepDisplay,
} from "./types.js";

interface FrameParameters {
  action?: string;
  displaySettings?: DisplaySettings;
  fullDisplaySettings?: StepDisplay[];
  height?: number;
  messageStepName?: string;
  name?: string;
  payload?: Fields;
  requestId?: string;
  route?: string;
  system?: boolean;
  title?: string;
}
interface FrameEvent {
  instanceId: string;
  method: string;
  parameters?: FrameParameters;
}
type Handler = (
  message: ShownMessage,
  parameters: FrameParameters
) => Promise<void> | void;

const longestTimer = 2 ** 31 - 1;

const openPage = (address: string) => {
  if (address.startsWith("mailto:") || isWebAddress(address)) {
    location.href = address;
  }
};
const parseProperties = (encoded: string | null): MessageProperties =>
  // SAFETY: The account wrote these properties, and every reader checks them.
  (encoded ? JSON.parse(atob(encoded)) : {}) as MessageProperties;

const changeRoute: Handler = (message, { route }) => {
  if (route !== undefined) {
    message.currentRoute = route;
  }
  message.renderStartTime = Date.now();
};

/** Answers what the page inside a message frame reports. */
export class FrameMessages {
  readonly #api: MessageApi;
  readonly #board: MessageBoard;
  readonly #embeds: EmbedState;
  readonly #frames: Frames;
  readonly #handlers: ReadonlyMap<string, Handler>;
  readonly #queue: StoredQueue;
  readonly #session: Session;
  #warned = false;

  constructor(
    session: Session,
    parts: {
      api: MessageApi;
      board: MessageBoard;
      embeds: EmbedState;
      frames: Frames;
      queue: StoredQueue;
    }
  ) {
    this.#session = session;
    this.#api = parts.api;
    this.#board = parts.board;
    this.#embeds = parts.embeds;
    this.#frames = parts.frames;
    this.#queue = parts.queue;
    this.#handlers = new Map<string, Handler>([
      ["changeMessageStep", this.#changeStep],
      ["error", this.#fail],
      ["eventDispatched", this.#dispatch],
      ["routeChanged", changeRoute],
      ["routeError", this.#fail],
      ["routeLoaded", this.#load],
      [
        "sizeChanged",
        (message, { height = 0 }) => this.#frames.resize(message, height),
      ],
      ["stepChangeRequested", this.#requestStep],
      ["tap", this.#tap],
      [
        "titleChanged",
        (message, { title = "" }) => {
          const frame = findFrame(message);
          if (frame) {
            frame.title = title;
          }
        },
      ],
    ]);
  }

  listen() {
    window.addEventListener(
      "message",
      async (event: MessageEvent<{ gist?: FrameEvent } | null>) => {
        const gist = event.data?.gist;
        if (!gist) {
          return;
        }
        if (event.origin !== this.#api.trustedOrigin) {
          this.#warn(event.origin);
          return;
        }
        const message = this.#session.find(gist.instanceId);
        if (message) {
          await this.#handlers.get(gist.method)?.(
            message,
            gist.parameters ?? {}
          );
        }
      },
      { signal: this.#session.signal }
    );
  }

  #warn(origin: string) {
    if (!this.#warned && this.#session.config.endpoints?.renderer) {
      this.#warned = true;
      console.warn(
        `Gist: ignored a message frame on ${origin}, because endpoints.renderer names another origin. The proxy must keep the frame on its own host.`
      );
    }
  }

  readonly #load: Handler = async (message, parameters) => {
    const session = this.#session;
    await this.#queue.finishLoading(message.queueId ?? "");
    if (session.signal.aborted) {
      return;
    }
    if (parameters.route !== undefined) {
      message.currentRoute = parameters.route;
    }
    if (message.displaySettings) {
      this.#frames.sendSteps(message);
    } else if (parameters.fullDisplaySettings) {
      message.displaySettings = parameters.fullDisplaySettings;
    }
    if (session.isPreview(message)) {
      session.preview?.loaded(message);
    }
    const { firstLoad, isDisplayChange } = message;
    const isTooltip = displayType(message) === "tooltip";
    if (isTooltip) {
      this.#frames.tooltips.restyle(message, parameters.displaySettings);
    }
    if (!firstLoad && !isDisplayChange) {
      return;
    }
    message.firstLoad = false;
    message.isDisplayChange = false;
    if (isTooltip) {
      const isPlaced = await this.#frames.tooltips.reveal(message);
      if (session.signal.aborted) {
        return;
      }
      if (!isPlaced) {
        if (!session.isPreview(message)) {
          session.reportError(message);
          await this.#board.remove(message);
        }
        return;
      }
    } else if (message.overlay) {
      this.#frames.revealModal(message, () =>
        this.#board.close(message.instanceId)
      );
    } else {
      this.#frames.revealInline(message);
    }
    if (firstLoad && !isDisplayChange) {
      await this.#reportShown(message);
    }
  };

  async #reportShown(message: ShownMessage) {
    const display = readDisplay(message);
    this.#session.log(`Message shown: ${message.messageId}`);
    this.#session.events.dispatch("messageShown", message);
    if (message.embedId) {
      if (display.embedFrequency === "onceEver") {
        this.#embeds.hide(message.embedId);
      }
      if (!display.logsEmbedView) {
        return;
      }
    } else if (display.persistent) {
      return;
    }
    await this.#board.logView(message);
  }

  readonly #tap: Handler = async (
    message,
    { action = "", name = "", system }
  ) => {
    this.#session.reportAction(message, action, name);
    if (isFlag(system) && system && !readDisplay(message).persistent) {
      await this.#board.dismiss(message);
      return;
    }
    if (!action.startsWith("gist:") || !URL.canParse(action)) {
      return;
    }
    const { href, searchParams } = new URL(action);
    const [command] = href.replace("gist://", "").split("?");
    if (command === "close") {
      await this.#board.close(message.instanceId);
    } else if (command === "snooze") {
      const minutes = Math.trunc(Number(searchParams.get("showIn")));
      await this.#snooze(message, minutes > 0 ? minutes : 60);
    } else if (command === "showMessage") {
      const messageId = searchParams.get("messageId");
      if (messageId) {
        const properties = parseProperties(searchParams.get("properties"));
        this.#board.show({ messageId, properties });
      }
    } else if (command === "loadPage") {
      // The address can hold a query of its own, so take all that follows.
      openPage(href.slice(href.indexOf("?url=") + 5));
    }
  };

  async #snooze(message: ShownMessage, minutes: number) {
    const { embedId, queueId } = message;
    if (embedId) {
      this.#embeds.hide(embedId, minutes);
    } else if (queueId && readDisplay(message).persistent) {
      await this.#queue.snooze(queueId, minutes);
      if (minutes * minute <= longestTimer) {
        later(this.#session.signal, minutes * minute, () =>
          this.#session.showWaiting()
        );
      }
    } else {
      await this.#board.finish(message);
    }
    await this.#board.dismiss(message, "snoozed");
    await this.#session.showWaiting();
  }

  readonly #requestStep: Handler = async (message, parameters) => {
    const { displaySettings, messageStepName, name, requestId } = parameters;
    if (!messageStepName) {
      this.#session.log("A step change came without the name of the step.");
      return;
    }
    const isElsewhere = await this.openStepPage(
      message,
      messageStepName,
      displaySettings,
      name
    );
    if (!isElsewhere) {
      this.#frames.post(message, {
        action: "showStep",
        requestId,
        stepId: messageStepName,
      });
    }
  };

  /** Go on with a message on another page. */
  async openStepPage(
    message: ShownMessage,
    step: string,
    wanted?: DisplaySettings,
    name = ""
  ) {
    const address = wanted?.pageUrl;
    if (!address || isCurrentPage(address) || !isWebAddress(address)) {
      return false;
    }
    const session = this.#session;
    session.reportAction(message, `gist://loadPage?url=${address}`, name);
    if (readDisplay(message).persistent || isUnlimited(message)) {
      await this.#queue.saveStep(message.queueId ?? "", {
        displaySettings: wanted,
        stepName: step,
      });
    }
    const { preview } = session;
    if (preview) {
      await preview.flush();
    }
    if (!session.signal.aborted) {
      openPage(
        preview?.pageAddress(address, step, wanted.displayType) ?? address
      );
    }
    return true;
  }

  readonly #changeStep: Handler = async (message, parameters) => {
    const { displaySettings, messageStepName } = parameters;
    if (messageStepName && this.#session.isPreview(message)) {
      this.#session.preview?.stepChanged(messageStepName, message);
    }
    if (readDisplay(message).persistent || isUnlimited(message)) {
      await this.#queue.saveStep(message.queueId ?? "", {
        ...(displaySettings && { displaySettings }),
        ...(messageStepName !== undefined && { stepName: messageStepName }),
      });
    }
    if (this.#session.signal.aborted) {
      return;
    }
    if (
      displaySettings &&
      !message.embedId &&
      needsReload(message, displaySettings)
    ) {
      await this.#board.move(message, messageStepName ?? null, displaySettings);
    } else if (displayType(message) === "tooltip") {
      this.#frames.tooltips.restyle(message, displaySettings);
    }
  };

  readonly #dispatch: Handler = (_message, { name, payload }) => {
    this.#session.events.dispatch("eventDispatched", {
      ...(name !== undefined && { name }),
      payload: fieldsOf(payload),
    });
  };

  readonly #fail: Handler = async (message) => {
    this.#session.reportError(message);
    await this.#board.remove(message, false);
  };
}
