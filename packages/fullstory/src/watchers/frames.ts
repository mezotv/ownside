import { listOf } from "@ownside/core/values";
import { isElement } from "@ownside/replay/dom";

import { readEvent } from "../events.js";
import {
  frameCodes,
  hasApi,
  inspectFrame,
  isOwnAddress,
  unfinished,
} from "../frame-check.js";
import type { FrameWindow } from "../frame-check.js";
import type { FrameRecording } from "../frame-host.js";
import { commands, post, readMessage } from "../frame-messages.js";
import type { FrameMessage } from "../frame-messages.js";
import { readableOrigin, readOrigins } from "../frame-origins.js";
import { kinds } from "../kinds.js";
import type { CreateWatcher, Scope } from "../scope.js";

/** Frame sets are obsolete, but their frames work the same way. */
const isFrame = (node: Node): node is HTMLIFrameElement =>
  isElement(node) && /^i?frame$/u.test(node.localName);

const isAnswering = (
  { contentWindow }: HTMLIFrameElement,
  namespace: string
) => {
  try {
    // SAFETY: The check only reads a field, which throws for frames of other origins.
    return (
      contentWindow !== null && hasApi(contentWindow as FrameWindow, namespace)
    );
  } catch {
    return true;
  }
};

/** A frame of the recording, for as long as its element is in the page. */
class WatchedFrame {
  readonly element: HTMLIFrameElement;
  readonly id: number;
  readonly #description: string;
  readonly #scope: Scope;
  readonly #controller = new AbortController();
  /** Where the recorder of the frame said it is. Until then the address of the element tells. */
  #origin: string | undefined;
  #recording: FrameRecording | undefined;
  #retried = false;

  constructor(scope: Scope, element: HTMLIFrameElement, id: number) {
    this.#scope = scope;
    this.element = element;
    this.id = id;
    const name = element.id ? `#${element.id}` : "";
    const address = element.src || scope.view.location.href;
    this.#description = `${id}${name}[src=${scope.scrub.strictUrl(address)}]`;
    this.#note(frameCodes.added);
  }

  start() {
    const { element } = this;
    const { environment } = this.#scope.page;
    if (!isOwnAddress(element) || isAnswering(element, environment.namespace)) {
      this.tell([commands.greet, this.id]);
    } else if (!environment.skipFrames) {
      this.#plan();
      element.addEventListener("load", this.#plan, {
        signal: this.#controller.signal,
      });
    }
  }

  tell(message: FrameMessage) {
    const { contentWindow } = this.element;
    const origin = this.#origin ?? this.#expectedOrigin();
    if (contentWindow && !this.#recording && origin !== undefined) {
      post(contentWindow, origin, message);
    }
  }

  /** Only pages that the site trusts learn about the recording. */
  #expectedOrigin() {
    const { element } = this;
    const { page, view } = this.#scope;
    if (isOwnAddress(element)) {
      return readableOrigin(view);
    }
    const { origin } = new URL(element.src);
    return readOrigins(page.environment.frameOrigins).has(origin)
      ? origin
      : undefined;
  }

  setConsent(granted: boolean) {
    if (this.#recording) {
      this.#recording.setConsent(granted);
    } else {
      this.tell([commands.consent, granted]);
    }
  }

  identify(origin: string) {
    this.#origin = origin;
    const { page, place } = this.#scope;
    this.tell([
      commands.identify,
      this.id,
      place ? [...place.PIds, place.FId] : [],
      ...page.frames.introduce(),
    ]);
  }

  stop() {
    this.#controller.abort();
    this.#recording?.stop();
    this.#recording = undefined;
  }

  #note(code: number) {
    this.#scope.record(kinds.frame, [this.id, this.#description, code]);
  }

  /** Look at the frame when that does not slow down the page. */
  readonly #plan = () => {
    this.#scope.page.measure.add(() =>
      this.#scope.guard(() => {
        if (!this.#controller.signal.aborted) {
          this.#record();
        }
      })
    );
  };

  #record() {
    const { code, view } = inspectFrame(
      this.element,
      this.#scope.page.environment.namespace
    );
    if (view === undefined) {
      this.#note(code);
      if (unfinished.has(code) && !this.#retried) {
        this.#retried = true;
        this.#retry();
      }
      return;
    }
    const { page, place } = this.#scope;
    this.#recording?.stop();
    this.#recording = page.frames.create(view, {
      FId: this.id,
      PIds: place ? [...place.PIds, place.FId] : [],
    });
    this.#note(frameCodes.recorded);
  }

  #retry() {
    const { contentDocument } = this.element;
    if (!contentDocument) {
      return;
    }
    const observer = new this.#scope.view.MutationObserver(() => {
      observer.disconnect();
      this.#plan();
    });
    observer.observe(contentDocument, { childList: true, subtree: true });
    this.#controller.signal.addEventListener(
      "abort",
      () => observer.disconnect(),
      { once: true }
    );
  }
}

/** Record the frames of the page, or work with the recorders in them. */
export const watchFrames: CreateWatcher = (scope) => {
  const { cleanup, listen, page, view } = scope;
  const { frames: host } = page;
  const watched = new Map<number, WatchedFrame>();
  const tell = (message: FrameMessage) => {
    for (const frame of watched.values()) {
      if (message[0] === commands.consent) {
        frame.setConsent(message[1] === true);
      } else {
        frame.tell(message);
      }
    }
  };
  host.tellers.add(tell);
  cleanup(() => {
    host.tellers.delete(tell);
    for (const frame of watched.values()) {
      frame.stop();
    }
    watched.clear();
  });

  const trusted = readOrigins(page.environment.frameOrigins);
  const answer = (
    source: Window,
    origin: string,
    [command, ...values]: FrameMessage
  ) => {
    if (command === commands.request) {
      for (const frame of watched.values()) {
        if (frame.element.contentWindow === source) {
          frame.identify(origin);
        }
      }
    } else if (command === commands.events) {
      const [events, signature] = values;
      if (signature === host.signature) {
        host.forward(listOf(events).map(readEvent));
      } else {
        post(source, origin, [commands.shutdown]);
      }
    } else if (command === commands.endPreview) {
      host.endPreview();
    }
  };
  listen(view, ["message"], (event) => {
    // SAFETY: Only messages have this type.
    const message = event as MessageEvent;
    // SAFETY: Workers do not send messages to a window, so the source is a window or nothing.
    const source = message.source as Window | null;
    const { origin } = message;
    const isTrusted = origin === readableOrigin(view) || trusted.has(origin);
    const content = isTrusted ? readMessage(message) : undefined;
    if (content && source && source !== view && source.parent === view) {
      answer(source, origin, content);
    }
  });

  return {
    onAdd({ id, node }) {
      if (!isFrame(node)) {
        return;
      }
      const frame = new WatchedFrame(scope, node, id);
      watched.set(id, frame);
      frame.start();
    },
    onRemove({ id }) {
      watched.get(id)?.stop();
      watched.delete(id);
    },
  };
};
