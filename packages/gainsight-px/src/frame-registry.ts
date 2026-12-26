import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";

import type {
  FrameContext,
  FrameMessage,
  ReceivedMessage,
} from "./frame-messages.js";
import {
  createMessageId,
  isBelow,
  names,
  post,
  receive,
} from "./frame-messages.js";
import { isFrame } from "./nodes.js";
import { findAll } from "./selectors.js";

/** A frame that has a copy of PX. */
export interface Frame {
  id: string;
  origin: string;
  source: Window;
}
export interface FrameAnswer {
  content: Fields;
  /** The ID of the frame that sent the answer last. */
  frame: string;
  source: Window;
}
type Handler = (message: ReceivedMessage) => void;
export interface AskOptions {
  /** Ask only this frame. */
  only?: Frame | undefined;
  /** Ask every frame but the one with this ID. */
  without?: string | undefined;
}
/** How long the page waits for its frames. */
const patience = 200;

/** The window of the frame in this page that holds another window. */
const outermost = (source: Window) => {
  let current = source;
  while (current.parent !== window && current.parent !== current) {
    current = current.parent;
  }
  return current;
};

/** Knows the copies of PX in the frames of the page, and talks to them. */
export class FrameRegistry {
  readonly #answers = new Map<string, Handler>();
  readonly #context: FrameContext;
  readonly #frames = new Map<string, Frame>();
  readonly #handlers = new Map<string, Handler>();
  constructor(context: FrameContext) {
    this.#context = context;
  }
  /** Listen for copies in frames. */
  start(onRegistered: (frame: Frame) => void) {
    this.on(names.register, ({ frame: id, origin, source }) => {
      if (!this.#frames.has(id)) {
        const frame = { id, origin, source };
        this.#frames.set(id, frame);
        onRegistered(frame);
      }
    });
    this.on(names.unregister, ({ frame }) => this.#frames.delete(frame));
    this.on(names.findParent, ({ frame: id, request, source }) => {
      const frame = this.#frames.get(id);
      if (frame) {
        this.#send(frame, {
          content: { parentIframePathLength: this.#distance(source) },
          frame: id,
          request,
          type: names.findParentAnswer,
        });
      }
    });
    this.on(names.findTop, ({ content, frame, origin, request, source }) =>
      post(
        source,
        { content, frame, request, type: names.findTopAnswer },
        origin
      )
    );
    receive(this.#context, (message) => {
      if (isBelow(message.source)) {
        this.#answers.get(message.request)?.(message);
        this.#handlers.get(message.type)?.(message);
      }
    });
  }
  on(type: string, handler: Handler) {
    this.#handlers.set(type, handler);
  }
  /** The frames that are still on the page. */
  get all() {
    for (const [id, { source }] of this.#frames) {
      if (source.closed) {
        this.#frames.delete(id);
      }
    }
    return [...this.#frames.values()];
  }
  get isEmpty() {
    return this.all.length === 0;
  }
  /** How many windows lie between a frame and the nearest one with PX. */
  #distance(source: Window) {
    let count = 1;
    let current = source.parent;
    while (
      current !== window &&
      !this.all.some((frame) => frame.source === current)
    ) {
      count += 1;
      current = current.parent;
    }
    return count;
  }
  #send({ origin, source }: Frame, message: FrameMessage) {
    const trusted = this.#context.settings.text("trustedOrigin");
    if (!trusted || trusted === origin) {
      post(source, message, origin);
    }
  }
  /** Send something that needs no answer. */
  tell(type: string, content: Fields, only?: Frame) {
    for (const frame of only ? [only] : this.all) {
      this.#send(frame, {
        content,
        frame: frame.id,
        request: createMessageId(),
        type,
      });
    }
  }
  /** Ask frames for something, and take the answers that arrive in time. */
  async ask(
    type: string,
    content: Fields,
    { only, without }: AskOptions = {}
  ): Promise<FrameAnswer[]> {
    const frames = (only ? [only] : this.all).filter(
      ({ id }) => id !== without
    );
    const { signal } = this.#context;
    if (frames.length === 0 || signal.aborted) {
      return [];
    }
    const request = createMessageId();
    const answers: FrameAnswer[] = [];
    const { promise, resolve } = Promise.withResolvers<FrameAnswer[]>();
    const cancel = later(signal, patience, () => resolve(answers));
    this.#answers.set(request, ({ content: answer, frame, source }) => {
      answers.push({ content: answer, frame, source });
      if (answers.length === frames.length) {
        resolve(answers);
      }
    });
    for (const frame of frames) {
      this.#send(frame, { content, frame: frame.id, request, type });
    }
    await promise;
    cancel();
    this.#answers.delete(request);
    return answers;
  }
  /** Ask one frame for something that can happen more than once. */
  follow(
    frame: Frame,
    type: string,
    content: Fields,
    onAnswer: () => void,
    signal: AbortSignal
  ) {
    const request = createMessageId();
    this.#answers.set(request, onAnswer);
    this.#send(frame, { content, frame: frame.id, request, type });
    signal.addEventListener("abort", () => this.#answers.delete(request), {
      once: true,
    });
  }
  /** The frame element of this page that a window belongs to. */
  holderOf(source: Window) {
    const wanted = outermost(source);
    return findAll(
      "iframe, frame",
      this.#context.settings.is("usesShadowDom")
    ).find((element) => isFrame(element) && element.contentWindow === wanted);
  }
}
