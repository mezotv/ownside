import { exposeGlobal, later } from "@ownside/core/client";
import type { Value } from "@ownside/core/values";

import type { EventEntry } from "./api-types.js";
import type { RecordedEvent } from "./events.js";
import type { FrameWindow } from "./frame-check.js";
import { FrameCommands } from "./frame-commands.js";
import type { FrameRecording } from "./frame-host.js";
import { initEvent } from "./init-config.js";
import type { InitConfig } from "./init-config.js";
import { kinds, reasons } from "./kinds.js";
import { Messages } from "./messages.js";
import { navigationType } from "./page-facts.js";
import type { EventQueue, FramePlace } from "./queue.js";
import { Recorder } from "./recorder.js";
import { firstLayout } from "./schedule.js";
import type { PageContext } from "./scope.js";
import { baseAddress, createScrubber } from "./scrub.js";
import type { Session } from "./session-link.js";
import { createRun, createStub } from "./stub.js";
import { recordingVersion } from "./version.js";
import { doctypeOf, layoutSize } from "./view.js";
import type { View } from "./view.js";
import { isTrusted } from "./watchers/targets.js";

export interface FramePageOptions {
  init: InitConfig | undefined;
  /** The document was recorded before, so its load event is known. */
  isRestart?: boolean;
  intercept: (listener: (event: RecordedEvent) => void) => void;
  page: PageContext;
  place: Required<FramePlace>;
  queue: EventQueue;
  session: Session | undefined;
  view: View;
}

/** The recording of one document in a frame. Its events join those of the page around it. */
export class FramePage implements FrameRecording {
  readonly commands: FrameCommands;
  readonly #context: PageContext;
  readonly #controller = new AbortController();
  readonly #options: FramePageOptions;
  readonly #recorder: Recorder;
  #removeApi: (() => void) | undefined;
  #ended = false;
  #isReady = false;
  #isLoaded = false;

  constructor(options: FramePageOptions) {
    const { init, intercept, page, place, queue, session, view } = options;
    this.#options = options;
    this.#describe();
    const messages = new Messages(
      page.settings.organization.maximumConsole,
      this.record
    );
    this.#context = {
      get consent() {
        return page.consent;
      },
      environment: page.environment,
      frames: page.frames,
      idle: page.idle,
      measure: page.measure,
      messages,
      resources: page.resources,
      save: page.save,
      settings: page.settings,
      split: page.split,
    };
    this.#recorder = new Recorder({
      intercept,
      page: this.#context,
      place,
      queue,
      view,
    });
    messages.clean = this.#recorder.scope.scrub.log;
    this.commands = new FrameCommands({
      environment: page.environment,
      init,
      messages,
      nodeId: (node) => this.nodeId(node),
      record: this.record,
      session: () => session,
    });
    this.#listen();
    void this.#lay();
  }

  readonly record = ({ Args, Kind, resolve }: EventEntry) => {
    const { place, queue } = this.#options;
    if (!this.#controller.signal.aborted) {
      queue.record(Kind, Args, place, resolve);
    }
  };

  nodeId(node: Value | Node) {
    // SAFETY: The tree only looks the value up, so any other value gives 0.
    return this.#recorder.scope.tree.id(node as Node);
  }

  /** The page in the frame can describe itself, like one with its own snippet. */
  offerApi() {
    const stub = createStub();
    stub._api = createRun(this.commands.run);
    stub._fs_loaded = true;
    // SAFETY: The check before the recording found that this global is free.
    const view = this.#options.view as FrameWindow;
    this.#removeApi = exposeGlobal(
      view,
      this.#options.page.environment.namespace,
      stub
    );
  }

  setConsent(granted: boolean) {
    const event = { Args: [granted, 1], Kind: kinds.consent };
    if (granted) {
      this.record(event);
    }
    this.#recorder.refresh();
    this.#options.queue.flush();
    if (!granted) {
      this.record(event);
    }
  }

  stop(reason?: number) {
    if (!this.#controller.signal.aborted) {
      if (reason !== undefined && !this.#ended) {
        this.record({ Args: [reason], Kind: kinds.unload });
      }
      this.#finish();
      this.#controller.abort();
    }
  }

  /** Write the rest and leave the document as it was. */
  #finish() {
    if (!this.#ended) {
      this.#ended = true;
      this.#recorder.finish();
      this.#recorder.stop();
      this.#removeApi?.();
    }
  }

  #describe() {
    const { page, view } = this.#options;
    const { document, location: address } = view;
    const { strictUrl } = createScrubber(page.settings, view);
    const url = strictUrl(address.href);
    const referrer = document.referrer && strictUrl(document.referrer);
    this.record({
      Args: [strictUrl(baseAddress(view)), doctypeOf(document), url, referrer],
      Kind: kinds.document,
    });
    this.record({ Args: [page.consent, 1], Kind: kinds.firstConsent });
    this.record({
      Args: [url, navigationType(view)],
      Kind: kinds.firstNavigate,
    });
    this.record({
      Args: ["default", undefined, "dom", undefined, false],
      Kind: kinds.source,
    });
    this.#noteVisibility();
  }

  /** The size is known only after the first layout. */
  async #lay() {
    const { init, view } = this.#options;
    const { signal } = this.#controller;
    this.record({ Args: [recordingVersion], Kind: kinds.version });
    await firstLayout(view, signal);
    if (signal.aborted || this.#ended) {
      return;
    }
    const { height, width } = layoutSize(view);
    this.record({ Args: [width, height], Kind: kinds.size });
    if (init) {
      this.record(initEvent(init));
    }
    // The next event needs the numbers of the nodes.
    this.#recorder.collect();
    this.#context.measure.add(() => {
      const { compatMode, scrollingElement } = view.document;
      this.record({
        Args: [this.nodeId(scrollingElement), compatMode],
        Kind: kinds.scrollingElement,
      });
    });
  }

  #noteVisibility() {
    const { visibilityState } = this.#options.view.document;
    this.record({ Args: [visibilityState], Kind: kinds.visibility });
  }

  #listen() {
    const { view } = this.#options;
    const { document } = view;
    const { signal } = this.#controller;
    const onReady = () => {
      if (!this.#isReady) {
        this.#isReady = true;
        this.record({ Args: [], Kind: kinds.domReady });
        this.#recorder.checkSoon();
      }
    };
    const onLoad = () => {
      onReady();
      // The browser completes its timing only after the event.
      later(signal, 0, () => {
        if (!this.#isLoaded && !this.#ended) {
          this.#isLoaded = true;
          this.#recorder.load();
          this.record({ Args: [], Kind: kinds.load });
          this.#recorder.checkSoon();
        }
      });
    };
    if (document.readyState === "complete" && !this.#options.isRestart) {
      onLoad();
    } else if (document.readyState !== "loading") {
      onReady();
    }
    document.addEventListener("DOMContentLoaded", onReady, { signal });
    view.addEventListener("load", onLoad, { signal });
    view.addEventListener("visibilitychange", () => this.#noteVisibility(), {
      signal,
    });
    view.addEventListener(
      "pagehide",
      (event) => {
        if (isTrusted(event) && !event.persisted) {
          // The page around the frame must not notice the removal of its element before this.
          this.#recorder.collect();
          this.#finish();
          this.record({ Args: [reasons.unload], Kind: kinds.unload });
        }
      },
      { signal }
    );
  }
}
