import { find, waitFor } from "./dom.js";
import type { EmbedState } from "./embed-state.js";
import type { MessageBoard } from "./message-board.js";
import type { Session } from "./session.js";
import type { EmbedDisplay, InAppMessage } from "./types.js";

const payloadAttribute = "data-cio-embed-payload";
const targetLimit = 10_000;

/** A message that the page itself holds, such as one that a CMS wrote into it. */
export interface EmbedPayload {
  display?: EmbedDisplay;
  embedId: string;
  message: InAppMessage;
  siteId?: string;
  /** Identifier or selector of the element. The default is `[data-cio-embed]`. */
  target?: string;
}

const readPayload = (script: HTMLScriptElement): EmbedPayload | undefined => {
  try {
    const payload: EmbedPayload = JSON.parse(script.textContent);
    const embedId = payload.embedId || script.getAttribute(payloadAttribute);
    return { ...payload, embedId: embedId ?? "" };
  } catch {
    return undefined;
  }
};

/** Shows messages in the elements that the page made for them. */
export class Embeds {
  readonly #board: MessageBoard;
  readonly #session: Session;
  readonly #state: EmbedState;

  constructor(session: Session, board: MessageBoard, state: EmbedState) {
    this.#session = session;
    this.#board = board;
    this.#state = state;
  }

  /** Show one message. The result is its instance, or null when it stays away. */
  async show({ display, embedId, message, target }: EmbedPayload) {
    const gist = message?.properties?.gist;
    if (!embedId || !message?.messageId || !gist?.encodedMessageHtml) {
      this.#session.log(`Embed ${embedId} has no message to show.`);
      return null;
    }
    const { rendered } = this.#state;
    if (rendered.has(embedId)) {
      return null;
    }
    const { tooltipPosition: _side, ...own } = message;
    const {
      position: _position,
      tooltipPosition: _gistSide,
      ...settings
    } = gist;
    if (display) {
      settings.embed = { ...display, ...settings.embed };
    }
    if (this.#state.isHidden(embedId)) {
      return null;
    }
    const place = target || `[data-cio-embed="${CSS.escape(embedId)}"]`;
    rendered.add(embedId);
    const element = await waitFor(place, targetLimit, this.#session.signal);
    const isFree = element && !element.querySelector(".gist-frame");
    const shown =
      isFree && !this.#session.signal.aborted
        ? this.#board.showIn(
            {
              ...own,
              embedId,
              overlay: false,
              position: null,
              properties: { ...message.properties, gist: settings },
            },
            place
          )
        : undefined;
    if (!shown || !find(place)) {
      rendered.delete(embedId);
    }
    return shown?.instanceId ?? null;
  }

  /** Show every message that the page holds in a script element with data. */
  async mount() {
    const scripts = document.querySelectorAll<HTMLScriptElement>(
      `script[type="application/json"][${payloadAttribute}]`
    );
    const payloads = [...scripts].flatMap(
      (script) => readPayload(script) ?? []
    );
    await Promise.all(payloads.map((payload) => this.show(payload)));
  }
}
